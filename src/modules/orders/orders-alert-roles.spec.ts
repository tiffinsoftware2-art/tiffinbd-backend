import { OrdersService } from './orders.service';

// The live order.created event says which roles are chosen to ring, so a phone
// that is connected obeys the same setting the push does.

const order = {
  id: 'o1',
  externalId: 'ext-1',
  source: 'WEBSITE',
  orderType: 'DELIVERY',
  status: 'PENDING',
  branchId: 'b1',
  branchName: 'Branch One',
  customer: { name: 'Ann', phone: '017' },
  items: [{ name: 'Rice', quantity: 1, price: 10, notes: '' }],
  totalAmount: '10.00',
  paymentStatus: 'PENDING',
  createdAt: new Date('2026-12-03T00:00:00Z'),
  updatedAt: new Date('2026-12-03T00:00:00Z'),
};

function build(alertConfig?: { getConfig: () => Promise<unknown> }) {
  const repo = { create: jest.fn(async () => order) };
  const gateway = { emit: jest.fn() };
  const events = { publish: jest.fn(async () => undefined) };
  const service = new OrdersService(
    repo as never,
    events as never,
    gateway as never,
    {} as never,
    {} as never,
    {} as never,
    alertConfig as never,
  );
  return { service, gateway, events };
}

describe('OrdersService — alertRoles on the live order.created event', () => {
  it('includes the roles chosen for the new-order alarm', async () => {
    const { service, gateway } = build({
      getConfig: async () => ({ newOrder: { roles: ['BRANCH_MANAGER', 'STAFF'], escalateAfterSeconds: 30 } }),
    });
    await service.storeOrder({} as never, 'b1');
    expect(gateway.emit).toHaveBeenCalledTimes(1);
    const [event, payload, branchId] = gateway.emit.mock.calls[0] as [string, { alertRoles?: string[] }, string];
    expect(event).toBe('order.created');
    expect(payload.alertRoles).toEqual(['BRANCH_MANAGER', 'STAFF']);
    expect(branchId).toBe('b1');
  });

  it('still announces the order, with no alertRoles, when the config cannot be read', async () => {
    const { service, gateway } = build({
      getConfig: async () => {
        throw new Error('db down');
      },
    });
    await service.storeOrder({} as never, 'b1');
    expect(gateway.emit).toHaveBeenCalledTimes(1);
    expect((gateway.emit.mock.calls[0] as [string, { alertRoles?: string[] }])[1].alertRoles).toBeUndefined();
  });

  it('still announces the order, with no alertRoles, when there is no config service', async () => {
    const { service, gateway } = build(undefined);
    await service.storeOrder({} as never, 'b1');
    expect(gateway.emit).toHaveBeenCalledTimes(1);
    expect((gateway.emit.mock.calls[0] as [string, { alertRoles?: string[] }])[1].alertRoles).toBeUndefined();
  });

  it('does not change what the notification service receives', async () => {
    const { service, events } = build({
      getConfig: async () => ({ newOrder: { roles: ['STAFF'], escalateAfterSeconds: 30 } }),
    });
    await service.storeOrder({} as never, 'b1');
    expect(events.publish).toHaveBeenCalledTimes(1);
    const [key, body] = events.publish.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(key).toBe('order.created');
    expect(body).not.toHaveProperty('alertRoles');
    expect(body).toMatchObject({ orderId: 'o1', branchId: 'b1', source: 'WEBSITE' });
  });
});
