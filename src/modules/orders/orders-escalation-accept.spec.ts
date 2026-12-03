import { ConflictException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum';
import type { AlertConfig } from '../settings/alert-config';
import { OrderStatus } from './entities/order.entity';
import { assertNotLockedByEscalation } from './escalation-lock';
import { OrdersService } from './orders.service';

const { SUPER_ADMIN, ADMIN, BUSINESS_HEAD, MANAGER, BRANCH_MANAGER, STAFF } = UserRole;

const actor = (role: UserRole, branchId: string | null = null) =>
  ({ sub: `user-${role}`, username: role, role, branchId, must_change_password: false }) as never;

const baseOrder = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  status: OrderStatus.ESCALATED,
  branchId: 'b1',
  escalatedAt: new Date(),
  archivedAt: null,
  isCompleted: false,
  settledAt: null,
  hasPendingDeleteRequest: false,
  paymentStatus: 'PENDING',
  ...over,
});

const config = (over: Partial<AlertConfig['escalationAccept']> = {}): AlertConfig => ({
  newOrder: { roles: [BRANCH_MANAGER, STAFF], escalateAfterSeconds: 30 },
  // Manager at once, Admin after 60s, Super Admin after a further 120s
  escalation: [
    { roles: [MANAGER], waitSeconds: 60 },
    { roles: [ADMIN], waitSeconds: 120 },
    { roles: [SUPER_ADMIN], waitSeconds: 0 },
  ],
  escalationAccept: { roles: [MANAGER, ADMIN, SUPER_ADMIN], onlyOnceAlarmed: false, ...over },
});

function build(order: unknown, cfg?: AlertConfig | Error) {
  const saved = { ...(order as object), status: OrderStatus.ACCEPTED, acceptedAt: new Date(), branchId: 'b1', id: 'o1' };
  const repo = {
    findById: jest.fn(async () => order),
    accept: jest.fn(async () => saved),
    completeOrder: jest.fn(async () => ({ completedAt: new Date(), completedBy: 'u' })),
  };
  const gateway = { emit: jest.fn() };
  const events = { publish: jest.fn(async () => undefined) };
  const alertConfig =
    cfg === undefined
      ? undefined
      : { getConfig: jest.fn(async () => { if (cfg instanceof Error) throw cfg; return cfg; }) };
  const service = new OrdersService(repo as never, events as never, gateway as never, {} as never, {} as never, {} as never, alertConfig as never);
  return { service, repo, gateway, events };
}

describe('accepting an ESCALATED order', () => {
  it('lets the Manager accept, as a real accept: ACCEPTED under their name, announced to everyone', async () => {
    const { service, repo, gateway, events } = build(baseOrder(), config());
    await service.acceptOrder('o1', actor(MANAGER));
    expect(repo.accept).toHaveBeenCalledWith(expect.anything(), 'user-MANAGER', 'Escalated order accepted');
    expect(gateway.emit).toHaveBeenCalledWith('order.accepted', expect.objectContaining({ orderId: 'o1', acceptedBy: 'user-MANAGER' }), 'b1');
    expect(events.publish).toHaveBeenCalledWith('order.accepted', expect.objectContaining({ orderId: 'o1' }));
  });

  it.each([STAFF, BRANCH_MANAGER])('never lets %s accept — outlet roles are locked out', async (role) => {
    const { service, repo } = build(baseOrder(), config());
    await expect(service.acceptOrder('o1', actor(role, 'b1'))).rejects.toThrow(ForbiddenException);
    expect(repo.accept).not.toHaveBeenCalled();
  });

  it('refuses a role the Super Admin did not choose', async () => {
    const { service, repo } = build(baseOrder(), config());
    await expect(service.acceptOrder('o1', actor(BUSINESS_HEAD))).rejects.toThrow(/job title cannot accept/);
    expect(repo.accept).not.toHaveBeenCalled();
  });

  it('lets a role the Super Admin chose accept', async () => {
    const { service, repo } = build(baseOrder(), config({ roles: [MANAGER, BUSINESS_HEAD, SUPER_ADMIN] }));
    await service.acceptOrder('o1', actor(BUSINESS_HEAD));
    expect(repo.accept).toHaveBeenCalled();
  });

  it('always lets the Super Admin accept, even if the saved list somehow lacks them', async () => {
    const { service, repo } = build(baseOrder(), config({ roles: [MANAGER] }));
    await service.acceptOrder('o1', actor(SUPER_ADMIN));
    expect(repo.accept).toHaveBeenCalled();
  });

  describe('with "only once alarmed" ON', () => {
    const on = config({ onlyOnceAlarmed: true });

    it('lets the Manager accept at once but holds the Admin back until step 2', async () => {
      const { service, repo } = build(baseOrder({ escalatedAt: new Date() }), on);
      await expect(service.acceptOrder('o1', actor(ADMIN))).rejects.toThrow(/has not reached you yet/);
      expect(repo.accept).not.toHaveBeenCalled();
      await service.acceptOrder('o1', actor(MANAGER));
      expect(repo.accept).toHaveBeenCalledTimes(1);
    });

    it('lets the Admin accept once step 2 has fired', async () => {
      const { service, repo } = build(baseOrder({ escalatedAt: new Date(Date.now() - 70_000) }), on);
      await service.acceptOrder('o1', actor(ADMIN));
      expect(repo.accept).toHaveBeenCalled();
    });

    it('never holds the Super Admin back', async () => {
      const { service, repo } = build(baseOrder({ escalatedAt: new Date() }), on);
      await service.acceptOrder('o1', actor(SUPER_ADMIN));
      expect(repo.accept).toHaveBeenCalled();
    });
  });

  it.each([
    ['archived', { archivedAt: new Date() }, /archived/],
    ['completed', { isCompleted: true }, /completed/],
    ['settled', { settledAt: new Date() }, /settled/],
  ])('refuses an order that is already %s', async (_n, over, re) => {
    const { service, repo } = build(baseOrder(over), config());
    await expect(service.acceptOrder('o1', actor(MANAGER))).rejects.toThrow(ConflictException);
    await expect(service.acceptOrder('o1', actor(MANAGER))).rejects.toThrow(re);
    expect(repo.accept).not.toHaveBeenCalled();
  });

  it('falls back to the default (Manager and above, at once) with no config service', async () => {
    const { service, repo } = build(baseOrder(), undefined);
    await service.acceptOrder('o1', actor(MANAGER));
    expect(repo.accept).toHaveBeenCalled();
  });

  it('falls back to the default when the config cannot be read', async () => {
    const { service, repo } = build(baseOrder(), new Error('db down'));
    await service.acceptOrder('o1', actor(ADMIN));
    expect(repo.accept).toHaveBeenCalled();
  });
});

describe('accepting a PENDING order is unchanged', () => {
  it.each([STAFF, MANAGER])('%s can accept a pending order as before', async (role) => {
    const { service, repo } = build(baseOrder({ status: OrderStatus.PENDING }), config());
    await service.acceptOrder('o1', actor(role, 'b1'));
    expect(repo.accept).toHaveBeenCalledWith(expect.anything(), `user-${role}`, 'Order accepted');
  });

  it('an order that is already ACCEPTED is still refused', async () => {
    const { service } = build(baseOrder({ status: OrderStatus.ACCEPTED }), config());
    await expect(service.acceptOrder('o1', actor(MANAGER))).rejects.toThrow(ConflictException);
  });
});

describe('outlet roles are locked out of everything on an ESCALATED order', () => {
  it.each([STAFF, BRANCH_MANAGER])('%s cannot complete it', async (role) => {
    const { service, repo } = build(baseOrder(), config());
    await expect(service.completeOrder('o1', actor(role, 'b1'))).rejects.toThrow(/has escalated/);
    expect(repo.completeOrder).not.toHaveBeenCalled();
  });

  it.each([STAFF, BRANCH_MANAGER])('%s cannot edit it', async (role) => {
    const { service } = build(baseOrder(), config());
    await expect(service.updateManualOrder('o1', {} as never, actor(role, 'b1'))).rejects.toThrow(/has escalated/);
  });

  it.each([STAFF, BRANCH_MANAGER])('%s cannot ask to delete it', async (role) => {
    const { service } = build(baseOrder(), config());
    await expect(service.createDeleteRequest('o1', { reason: 'x' } as never, actor(role, 'b1'))).rejects.toThrow(/has escalated/);
  });

  it('a Manager is not locked out', async () => {
    const { service, repo } = build(baseOrder(), config());
    await service.completeOrder('o1', actor(MANAGER));
    expect(repo.completeOrder).toHaveBeenCalled();
  });

  it('the outlet gets the order back once a Manager has accepted it (status ACCEPTED)', async () => {
    const { service, repo } = build(baseOrder({ status: OrderStatus.ACCEPTED }), config());
    await service.completeOrder('o1', actor(STAFF, 'b1'));
    expect(repo.completeOrder).toHaveBeenCalled();
  });

  it('a PENDING order is not locked either', () => {
    expect(() => assertNotLockedByEscalation({ status: OrderStatus.PENDING }, { role: STAFF })).not.toThrow();
  });
});

describe('getEscalationAccess', () => {
  it('returns the chosen roles and the timing switch', async () => {
    const { service } = build(baseOrder(), config({ roles: [MANAGER, SUPER_ADMIN], onlyOnceAlarmed: true }));
    expect(await service.getEscalationAccess()).toEqual({ roles: [MANAGER, SUPER_ADMIN], onlyOnceAlarmed: true });
  });

  it('returns the default with no config service, and when it cannot be read', async () => {
    const expected = { roles: [MANAGER, BUSINESS_HEAD, ADMIN, SUPER_ADMIN], onlyOnceAlarmed: false };
    expect(await build(baseOrder(), undefined).service.getEscalationAccess()).toEqual(expected);
    expect(await build(baseOrder(), new Error('x')).service.getEscalationAccess()).toEqual(expected);
  });
});
