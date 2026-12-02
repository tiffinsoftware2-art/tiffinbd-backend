import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserRole } from '../../common/enums/user-role.enum';
import {
  allowedLevels,
  AREA_BY_KEY,
  EDITABLE_ROLES,
  EditableRole,
  isEditableRole,
  LEVEL_RANK,
  PERMISSION_AREAS,
  PermissionLevel,
} from '../../common/permissions/permission-catalog';
import { RolePermission } from './entities/role-permission.entity';

// Re-read the table at least this often, in case another server instance
// changed a toggle. This instance's own changes apply at once.
const CACHE_MS = 30_000;

type Matrix = Map<string, PermissionLevel>; // `${role}:${area}` -> level

export interface MatrixCell {
  level: PermissionLevel;
  allowed: PermissionLevel[];
  default: PermissionLevel;
  changedAt: Date | null;
}

export interface MatrixArea {
  key: string;
  label: string;
  description: string;
  cells: Record<EditableRole, MatrixCell>;
}

@Injectable()
export class PermissionsService {
  private cache: { at: number; rows: Matrix } | null = null;

  constructor(
    @InjectRepository(RolePermission)
    private readonly repo: Repository<RolePermission>,
  ) {}

  private async stored(): Promise<Matrix> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS)
      return this.cache.rows;
    const rows = await this.repo.find();
    const map: Matrix = new Map(
      rows.map((r) => [`${r.role}:${r.area}`, r.level]),
    );
    this.cache = { at: Date.now(), rows: map };
    return map;
  }

  // The level this job title has on this page right now.
  async levelOf(role: UserRole, areaKey: string): Promise<PermissionLevel> {
    if (role === UserRole.SUPER_ADMIN) return PermissionLevel.EDIT;
    const area = AREA_BY_KEY.get(areaKey);
    if (!area || !isEditableRole(role)) return PermissionLevel.OFF;
    const saved = (await this.stored()).get(`${role}:${areaKey}`);
    const level = saved ?? area.defaults[role];
    // A saved value the catalog no longer allows (e.g. after a cap was
    // tightened) falls back to the highest level that is still allowed.
    const allowed = allowedLevels(area, role);
    if (allowed.includes(level)) return level;
    return allowed.reduce((best, l) =>
      LEVEL_RANK[l] <= LEVEL_RANK[level] && LEVEL_RANK[l] > LEVEL_RANK[best]
        ? l
        : best,
    );
  }

  async has(
    role: UserRole,
    areaKey: string,
    needed: PermissionLevel,
  ): Promise<boolean> {
    return LEVEL_RANK[await this.levelOf(role, areaKey)] >= LEVEL_RANK[needed];
  }

  // Every page's level for one job title. Used by the dashboard to show and
  // hide pages and buttons.
  async forRole(role: UserRole): Promise<Record<string, PermissionLevel>> {
    const out: Record<string, PermissionLevel> = {};
    for (const a of PERMISSION_AREAS)
      out[a.key] = await this.levelOf(role, a.key);
    return out;
  }

  // The whole grid, for the Permissions page.
  async matrix() {
    const rows = await this.repo.find();
    const changed = new Map(rows.map((r) => [`${r.role}:${r.area}`, r]));
    const areas: MatrixArea[] = [];
    for (const a of PERMISSION_AREAS) {
      const cells = {} as Record<EditableRole, MatrixCell>;
      for (const role of EDITABLE_ROLES) {
        cells[role] = {
          level: await this.levelOf(role, a.key),
          allowed: allowedLevels(a, role),
          default: a.defaults[role],
          changedAt: changed.get(`${role}:${a.key}`)?.updatedAt ?? null,
        };
      }
      areas.push({
        key: a.key,
        label: a.label,
        description: a.description,
        cells,
      });
    }
    return { roles: EDITABLE_ROLES, areas };
  }

  async set(
    role: string,
    areaKey: string,
    level: PermissionLevel,
    actorId: string,
  ) {
    if (!isEditableRole(role))
      throw new BadRequestException('Super Admin always has full access');
    const area = AREA_BY_KEY.get(areaKey);
    if (!area) throw new BadRequestException(`Unknown page "${areaKey}"`);
    if (!allowedLevels(area, role).includes(level)) {
      throw new BadRequestException(
        `${level} is not allowed for ${role} on ${area.label}`,
      );
    }
    if (level === area.defaults[role]) {
      // Back to the default: drop the row, so later default changes apply.
      await this.repo.delete({ role, area: areaKey });
    } else {
      await this.repo.save({ role, area: areaKey, level, updatedBy: actorId });
    }
    this.cache = null;
    return { role, area: areaKey, level };
  }

  async resetAll() {
    await this.repo.clear();
    this.cache = null;
    return { reset: true };
  }
}
