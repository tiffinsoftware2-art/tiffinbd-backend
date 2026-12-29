import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { JwtPayload } from '../auth/auth.service';
import { Branch } from '../branches/entities/branch.entity';
import { BranchStockService } from './branch-stock.service';
import { InventoryItem } from './entities/inventory-item.entity';
import { InventoryService } from './inventory.service';
import { KitchenService } from './kitchen.service';
import { StockLevelsService } from './stock-levels.service';

const user = { sub: 'u', role: 'ADMIN' } as unknown as JwtPayload;

function setup(kind: 'RAW' | 'FINAL') {
  const save = jest.fn();
  const requests = {
    findOneBy: jest.fn().mockResolvedValue(null),
    create: (v: object) => v,
    save,
  };
  const branches = {
    findOneBy: () => Promise.resolve({ id: 'b', name: 'B', is_active: true }),
  };
  const items = {
    findOne: () =>
      Promise.resolve({ id: 'i', name: 'I', is_active: true, kind }),
  };
  const dataSource = {
    getRepository: (e: unknown) =>
      e === Branch ? branches : e === InventoryItem ? items : requests,
  } as unknown as DataSource;
  const service = new StockLevelsService(
    dataSource,
    { resolveBranch: () => 'b' } as unknown as BranchStockService,
    {} as InventoryService,
    {} as KitchenService,
  );
  const ask = (source?: 'CENTRAL' | 'KITCHEN') =>
    service.createRefill(user, { item_id: 'i', quantity: 1, source });
  return { ask, save };
}

describe('refill request source', () => {
  it.each([
    ['RAW', undefined, 'CENTRAL'],
    ['FINAL', undefined, 'KITCHEN'],
    ['RAW', 'KITCHEN', 'KITCHEN'],
  ] as const)('%s item, asked of %s, goes to %s', async (kind, asked, to) => {
    const { ask, save } = setup(kind);
    await ask(asked);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ source: to }));
  });

  it('refuses to ask the central store for a final product', async () => {
    const { ask, save } = setup('FINAL');
    await expect(ask('CENTRAL')).rejects.toThrow(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });
});
