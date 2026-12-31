import {
  BranchStockMovement,
  BranchStockMovementType,
} from './entities/branch-stock-movement.entity';
import { InventoryPurchase } from './entities/inventory-purchase.entity';
import { KitchenReceipt, KitchenTransfer } from './entities/kitchen.entities';
import {
  StockPlace,
  StockReset,
  StockResetAction,
  StockResetLine,
} from './entities/stock-reset.entities';
import { ReportData, valueStock } from './stock-report-fifo';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const purchase = (at: number, quantity: number, total_price: number) =>
  ({
    item_id: 'i',
    quantity,
    total_price,
    purchased_at: day(at),
    created_at: day(at),
  }) as InventoryPurchase;
const line = (
  at: number,
  action: StockResetAction,
  quantity: number,
  value: number,
) =>
  ({
    item_id: 'i',
    place: StockPlace.CENTRAL,
    quantity,
    value,
    created_at: day(at),
    reset: { action, created_at: day(at) } as StockReset,
  }) as StockResetLine;
const move = (
  at: number,
  type: BranchStockMovementType,
  quantity: number,
  total_price: number | null = null,
) =>
  ({
    branch_id: 'b',
    item_id: 'i',
    type,
    quantity,
    total_price,
    occurred_at: day(at),
    created_at: day(at),
  }) as BranchStockMovement;
const report = (d: Partial<ReportData>) =>
  valueStock(
    {
      purchases: [],
      transfers: [],
      receipts: [],
      productions: [],
      kitchenTransfers: [],
      movements: [],
      resets: [],
      itemKind: new Map([['i', 'RAW']]),
      fallback: new Map([['i', 1]]),
      ...d,
    },
    day(1),
    day(31),
  );

describe('valueStock with raw materials sent on by the kitchen', () => {
  it('moves their cost from central to the kitchen to the outlet once', () => {
    const v = report({
      purchases: [purchase(2, 10, 50)],
      receipts: [
        {
          id: 'r',
          item_id: 'i',
          quantity: 6,
          total_value: 30,
          received_at: day(3),
          created_at: day(3),
        } as KitchenReceipt,
      ],
      kitchenTransfers: [
        {
          id: 'k',
          item_id: 'i',
          quantity: 4,
          transferred_at: day(4),
          created_at: day(4),
        } as KitchenTransfer,
      ],
      movements: [
        {
          ...move(4, BranchStockMovementType.KITCHEN_IN, 4, 20),
          kitchen_transfer_id: 'k',
        },
      ],
    });
    expect(v.get('main:i')!.close).toBe(20);
    expect(v.get('kitchen:i')!.close).toBe(10);
    expect(v.get('b:i')!.close).toBe(20);
  });
});

describe('valueStock with Stock Resets', () => {
  it('counts central stock set to zero as a correction', () => {
    const v = report({
      purchases: [purchase(2, 10, 50), purchase(4, 5, 100)],
      resets: [line(3, StockResetAction.ZERO, -10, 50)],
    }).get('main:i')!;
    expect(v.flow.corrections).toBe(-50);
    expect(v.close).toBe(100);
  });

  it('takes returned stock off what was sent, at its own price', () => {
    const v = report({
      resets: [line(3, StockResetAction.RETURN, 4, 20)],
    }).get('main:i')!;
    expect(v.flow.sent).toBe(-20);
    expect(v.close).toBe(20);
  });

  it('is worth nothing after an oversold outlet is set to zero', () => {
    const v = report({
      movements: [
        move(2, BranchStockMovementType.SALE, -5),
        move(3, BranchStockMovementType.PURCHASE, 8, 16),
        move(4, BranchStockMovementType.RESET, -3),
      ],
    }).get('b:i')!;
    expect(v.close).toBe(0);
  });

  it('covers a shortage when a reset brings it up to zero', () => {
    const v = report({
      movements: [
        move(2, BranchStockMovementType.SALE, -5),
        move(3, BranchStockMovementType.RESET, 5),
      ],
    }).get('b:i')!;
    expect(v.close).toBe(0);
  });

  it('takes what the kitchen sent back out of what it received', () => {
    const back = (place: StockPlace, quantity: number) => ({
      ...line(3, StockResetAction.RETURN, quantity, 20),
      place,
    });
    const out = report({
      purchases: [purchase(1, 10, 50)],
      receipts: [
        {
          id: 'r',
          item_id: 'i',
          quantity: 8,
          total_value: 40,
          received_at: day(2),
          created_at: day(2),
        } as KitchenReceipt,
      ],
      resets: [back(StockPlace.KITCHEN, -4), back(StockPlace.CENTRAL, 4)],
    });
    const main = out.get('main:i')!;
    const kitchen = out.get('kitchen:i')!;
    expect([main.flow.sent, main.close]).toEqual([20, 30]);
    expect([kitchen.flow.received, kitchen.close]).toEqual([20, 20]);
  });
});
