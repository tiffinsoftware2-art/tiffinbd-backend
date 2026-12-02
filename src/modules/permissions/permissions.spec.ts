import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Repository } from 'typeorm';
import {
  PERMISSION_KEY,
  PermissionRule,
} from '../../common/decorators/permission.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { RolePermission } from './entities/role-permission.entity';
import { PermissionsService } from './permissions.service';

const { OFF, VIEW, EDIT } = PermissionLevel;

function fakeRepo(rows: Partial<RolePermission>[] = []) {
  const store = [...rows] as RolePermission[];
  return {
    find: jest.fn(() => Promise.resolve([...store])),
    save: jest.fn((r: RolePermission) => {
      const i = store.findIndex((x) => x.role === r.role && x.area === r.area);
      if (i >= 0) store[i] = r;
      else store.push(r);
      return Promise.resolve(r);
    }),
    delete: jest.fn((w: { role: string; area: string }) => {
      const i = store.findIndex((x) => x.role === w.role && x.area === w.area);
      if (i >= 0) store.splice(i, 1);
      return Promise.resolve({});
    }),
    clear: jest.fn(() => {
      store.length = 0;
      return Promise.resolve();
    }),
  } as unknown as Repository<RolePermission>;
}

describe('PermissionsService', () => {
  it('uses today’s access when nothing was changed', async () => {
    const s = new PermissionsService(fakeRepo());
    expect(await s.levelOf(UserRole.ADMIN, 'menu')).toBe(EDIT);
    expect(await s.levelOf(UserRole.MANAGER, 'menu')).toBe(VIEW);
    expect(await s.levelOf(UserRole.STAFF, 'manual_order')).toBe(OFF);
    expect(await s.levelOf(UserRole.SUPER_ADMIN, 'cms')).toBe(EDIT);
  });

  it('applies a saved toggle at once, and dropping back to default removes the row', async () => {
    const repo = fakeRepo();
    const s = new PermissionsService(repo);
    await s.set(UserRole.MANAGER, 'menu', EDIT, 'u1');
    expect(await s.levelOf(UserRole.MANAGER, 'menu')).toBe(EDIT);
    await s.set(UserRole.MANAGER, 'menu', VIEW, 'u1');
    expect(await repo.find()).toHaveLength(0);
    expect(await s.levelOf(UserRole.MANAGER, 'menu')).toBe(VIEW);
  });

  it('refuses Super Admin, unknown pages and levels above a branch cap', async () => {
    const s = new PermissionsService(fakeRepo());
    await expect(
      s.set(UserRole.SUPER_ADMIN, 'menu', OFF, 'u1'),
    ).rejects.toThrow();
    await expect(s.set(UserRole.ADMIN, 'nope', VIEW, 'u1')).rejects.toThrow();
    await expect(s.set(UserRole.STAFF, 'users', VIEW, 'u1')).rejects.toThrow();
    await expect(
      s.set(UserRole.BRANCH_MANAGER, 'menu', EDIT, 'u1'),
    ).rejects.toThrow();
    await expect(s.set(UserRole.ADMIN, 'orders', OFF, 'u1')).rejects.toThrow();
  });

  it('caps a stored value the catalog no longer allows', async () => {
    const s = new PermissionsService(
      fakeRepo([{ role: UserRole.STAFF, area: 'menu', level: EDIT }]),
    );
    expect(await s.levelOf(UserRole.STAFF, 'menu')).toBe(VIEW);
  });
});

describe('RolesGuard with permission toggles', () => {
  function ctx(role: UserRole): ExecutionContext {
    return {
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    } as unknown as ExecutionContext;
  }
  function guard(
    meta: { roles?: UserRole[]; rule?: PermissionRule },
    service: PermissionsService,
  ) {
    const reflector = {
      getAllAndOverride: (key: string) =>
        key === ROLES_KEY
          ? meta.roles
          : key === PERMISSION_KEY
            ? meta.rule
            : undefined,
    } as unknown as Reflector;
    return new RolesGuard(reflector, service);
  }
  const rule = (
    area: string,
    level: PermissionLevel,
    withRoles = false,
  ): PermissionRule => ({ anyOf: [[area, level]], withRoles });

  it('lets the toggle grant access that the job title alone would not', async () => {
    const s = new PermissionsService(fakeRepo());
    await s.set(UserRole.MANAGER, 'menu', EDIT, 'u1');
    const g = guard({ roles: [UserRole.ADMIN], rule: rule('menu', EDIT) }, s);
    await expect(g.canActivate(ctx(UserRole.MANAGER))).resolves.toBe(true);
  });

  it('blocks an edit when the toggle is View only', async () => {
    const s = new PermissionsService(fakeRepo());
    const g = guard({ rule: rule('menu', EDIT) }, s);
    await expect(g.canActivate(ctx(UserRole.MANAGER))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('withRoles: the toggle can take away but not give a senior-only action', async () => {
    const s = new PermissionsService(fakeRepo());
    const g = guard(
      { roles: [UserRole.ADMIN], rule: rule('orders', EDIT, true) },
      s,
    );
    await expect(g.canActivate(ctx(UserRole.STAFF))).rejects.toThrow();
    await expect(g.canActivate(ctx(UserRole.ADMIN))).resolves.toBe(true);
    await s.set(UserRole.ADMIN, 'orders', VIEW, 'u1');
    await expect(g.canActivate(ctx(UserRole.ADMIN))).rejects.toThrow();
  });

  it('Super Admin always passes', async () => {
    const s = new PermissionsService(fakeRepo());
    const g = guard({ rule: rule('cms', EDIT) }, s);
    await expect(g.canActivate(ctx(UserRole.SUPER_ADMIN))).resolves.toBe(true);
  });
});
