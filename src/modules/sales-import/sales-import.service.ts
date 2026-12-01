import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Between, DataSource, In, IsNull } from 'typeorm';
import type { JwtPayload } from '../auth/auth.service';
import { User } from '../auth/entities/user.entity';
import { Branch } from '../branches/entities/branch.entity';
import { OrderCompletion } from '../orders/entities/order-completion.entity';
import { OrderDeleteRequest } from '../orders/entities/order-delete-request.entity';
import { OrderEditHistory } from '../orders/entities/order-edit-history.entity';
import { OrderHistory } from '../orders/entities/order-history.entity';
import {
  Order,
  OrderStatus,
  PaymentStatus,
} from '../orders/entities/order.entity';
import { PaymentChangeRequest } from '../orders/entities/payment-change-request.entity';
import { SalesImportBatch } from './entities/sales-import-batch.entity';
import {
  dhakaMoment,
  MAX_SALES_IMPORT_BYTES,
  ParsedFile,
  ParsedSale,
  parseSalesFile,
  RowProblem,
  SalesFileError,
} from './sales-import.parser';

const SOURCE_SYSTEM = 'CHILLYPOS';
const HISTORY_NOTE = 'Imported from ChillyPOS';
const CHUNK = 500;
const MAX_PROBLEMS_SHOWN = 200;

interface UploadedFile {
  buffer: Buffer;
  size: number;
  originalname: string;
}

type Breakdown = { key: string; orders: number; total: number };

export interface SalesImportResult {
  committed: boolean;
  batchId: string | null;
  fileName: string;
  branch: { id: string; name: string };
  dateFrom: string | null;
  dateTo: string | null;
  summary: {
    rowsRead: number;
    toImport: number;
    notImported: number;
    alreadyImported: number;
    problems: number;
  };
  totals: {
    orders: number;
    subTotal: number;
    discount: number;
    vat: number;
    total: number;
  };
  byMonth: Breakdown[];
  byPlatform: Breakdown[];
  byPayment: Breakdown[];
  problems: RowProblem[];
  // Orders TiffinBD itself already has for this branch in the same dates.
  // Not blocking, but a sign the same sales could be counted twice.
  existingOrdersInRange: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function breakdown(
  sales: ParsedSale[],
  keyOf: (s: ParsedSale) => string,
): Breakdown[] {
  const map = new Map<string, Breakdown>();
  for (const s of sales) {
    const k = keyOf(s);
    const b = map.get(k) ?? { key: k, orders: 0, total: 0 };
    b.orders += 1;
    b.total = round2(b.total + s.total);
    map.set(k, b);
  }
  return [...map.values()];
}

// Imports old sales (a cleaned ChillyPOS order history file) as ordinary
// orders, so Order History, Analytics and the Sales Report include them as
// if they had been entered on their platform. Run with commit=false for a
// preview that changes nothing, then commit=true to save.
//
// Imported orders are written straight to the database: no live-screen
// events, no RabbitMQ messages (so no phone alerts and no escalation timers),
// and no customer records. Each one is ACCEPTED and completed at its
// original time, so it is frozen like any finished order.
@Injectable()
export class SalesImportService {
  private readonly logger = new Logger(SalesImportService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run(
    branchId: string | undefined,
    file: UploadedFile | undefined,
    commit: boolean,
    actor: JwtPayload,
  ): Promise<SalesImportResult> {
    if (!branchId)
      throw new BadRequestException('Choose the branch these sales belong to');
    const branch = await this.dataSource
      .getRepository(Branch)
      .findOne({ where: { id: branchId } });
    if (!branch) throw new BadRequestException('That branch does not exist');
    if (!file || !file.buffer?.length)
      throw new BadRequestException('No file was sent');
    if (file.size > MAX_SALES_IMPORT_BYTES)
      throw new BadRequestException('File is too large (max 10 MB)');
    if (
      !/\.xlsx$/i.test(file.originalname) ||
      file.buffer.toString('latin1', 0, 2) !== 'PK'
    ) {
      throw new BadRequestException('Upload the cleaned sales file as .xlsx');
    }

    let parsed: ParsedFile;
    try {
      parsed = await parseSalesFile(file.buffer);
    } catch (e) {
      if (e instanceof SalesFileError) throw new BadRequestException(e.message);
      throw e;
    }
    const problems = [...parsed.problems];

    // Every row must belong to the branch chosen on the page.
    const wanted = branch.name.trim().toLowerCase();
    const sales: ParsedSale[] = [];
    for (const s of parsed.sales) {
      if (s.branch.trim().toLowerCase() !== wanted) {
        problems.push({
          row: s.row,
          orderId: s.orderId,
          messages: [`Branch is "${s.branch}", not ${branch.name}`],
        });
      } else {
        sales.push(s);
      }
    }
    problems.sort((a, b) => a.row - b.row);

    // Order IDs are built from branch + date + time, so the same file gives
    // the same IDs: anything already in the database is skipped, which makes
    // uploading a file twice harmless.
    const existing = await this.existingIds(sales.map((s) => s.orderId));
    const fresh = sales.filter((s) => !existing.has(s.orderId));

    const dates = fresh.map((s) => s.date).sort();
    const dateFrom = dates[0] ?? null;
    const dateTo = dates[dates.length - 1] ?? null;
    const existingOrdersInRange =
      dateFrom && dateTo
        ? await this.countTiffinOrders(branch.id, dateFrom, dateTo)
        : 0;

    const result: SalesImportResult = {
      committed: false,
      batchId: null,
      fileName: file.originalname,
      branch: { id: branch.id, name: branch.name },
      dateFrom,
      dateTo,
      summary: {
        rowsRead: sales.length + problems.length + parsed.notImported,
        toImport: fresh.length,
        notImported: parsed.notImported,
        alreadyImported: sales.length - fresh.length,
        problems: problems.length,
      },
      totals: {
        orders: fresh.length,
        subTotal: round2(fresh.reduce((t, s) => t + s.subTotal, 0)),
        discount: round2(fresh.reduce((t, s) => t + s.discountAmount, 0)),
        vat: round2(fresh.reduce((t, s) => t + s.vatAmount, 0)),
        total: round2(fresh.reduce((t, s) => t + s.total, 0)),
      },
      byMonth: breakdown(fresh, (s) => s.date.slice(0, 7)).sort((a, b) =>
        a.key.localeCompare(b.key),
      ),
      byPlatform: breakdown(fresh, (s) => s.source).sort(
        (a, b) => b.total - a.total,
      ),
      byPayment: breakdown(
        fresh,
        (s) =>
          s.paymentMethod ??
          (s.paymentStatus === PaymentStatus.DUE ? 'DUE' : 'NOT_RECORDED'),
      ).sort((a, b) => b.total - a.total),
      problems: problems.slice(0, MAX_PROBLEMS_SHOWN),
      existingOrdersInRange,
    };

    if (!commit) return result;

    // All or nothing: a file with problems is not imported at all, so no
    // month ends up with only part of its sales.
    if (problems.length) {
      throw new BadRequestException(
        `${problems.length} row(s) have problems. Fix them in the file and upload it again.`,
      );
    }
    if (!fresh.length)
      throw new BadRequestException(
        'Nothing to import: every order in this file is already imported.',
      );

    const batchId = randomUUID();
    await this.dataSource.transaction(async (m) => {
      await m.getRepository(SalesImportBatch).insert({
        id: batchId,
        branchId: branch.id,
        sourceSystem: SOURCE_SYSTEM,
        fileName: file.originalname.slice(0, 255),
        dateFrom: dateFrom,
        dateTo: dateTo,
        orderCount: fresh.length,
        totalAmount: result.totals.total,
        importedBy: actor.sub,
      });
      for (let i = 0; i < fresh.length; i += CHUNK) {
        const chunk = fresh
          .slice(i, i + CHUNK)
          .map((s) => ({ sale: s, id: randomUUID() }));
        await m
          .createQueryBuilder()
          .insert()
          .into(Order)
          .values(
            chunk.map(({ sale: s, id }) => ({
              id,
              externalId: s.orderId,
              source: s.source,
              orderType: s.orderType,
              status: OrderStatus.ACCEPTED,
              branchId: branch.id,
              customer: { name: s.customerName },
              items: [],
              totalAmount: s.total,
              rawPayload: {
                importedFrom: SOURCE_SYSTEM,
                fileName: file.originalname,
                row: s.row,
                data: s.raw,
              },
              createdBy: null,
              acceptedBy: null,
              acceptedAt: s.placedAt,
              escalatedAt: null,
              isUpdated: false,
              paymentStatus: s.paymentStatus,
              paymentMethod: s.paymentMethod,
              platformOrderId: s.platformOrderId,
              customerPhone: null,
              importBatchId: batchId,
              productSubtotal: s.subTotal,
              vatPercent: s.vatPercent,
              vatAmount: s.vatAmount,
              deliveryCharge: 0,
              platformFee: 0,
              discountType: s.discountType,
              discountValue: s.discountValue,
              discountAmount: s.discountAmount,
              createdAt: s.placedAt,
              updatedAt: s.placedAt,
            })),
          )
          .execute();
        await m
          .createQueryBuilder()
          .insert()
          .into(OrderCompletion)
          .values(
            chunk.map(({ sale: s, id }) => ({
              id: randomUUID(),
              orderId: id,
              completedBy: actor.sub,
              completedByRole: actor.role,
              completedAt: s.paidAt,
            })),
          )
          .execute();
        await m
          .createQueryBuilder()
          .insert()
          .into(OrderHistory)
          .values(
            chunk.map(({ sale: s, id }) => ({
              id: randomUUID(),
              orderId: id,
              status: OrderStatus.ACCEPTED,
              changedBy: actor.sub,
              note: HISTORY_NOTE,
              changedAt: s.placedAt,
            })),
          )
          .execute();
      }
    });
    this.logger.log({
      message: 'Sales imported',
      batchId,
      branch: branch.name,
      orders: fresh.length,
      total: result.totals.total,
      importedBy: actor.sub,
    });
    return { ...result, committed: true, batchId };
  }

  async listBatches() {
    const batches = await this.dataSource
      .getRepository(SalesImportBatch)
      .find({ order: { createdAt: 'DESC' } });
    const branchIds = [...new Set(batches.map((b) => b.branchId))];
    const userIds = [...new Set(batches.map((b) => b.importedBy))];
    const branches: Branch[] = branchIds.length
      ? await this.dataSource
          .getRepository(Branch)
          .find({ where: { id: In(branchIds) } })
      : [];
    const users: User[] = userIds.length
      ? await this.dataSource
          .getRepository(User)
          .find({ where: { id: In(userIds) } })
      : [];
    const branchName = new Map<string, string>(
      branches.map((b) => [b.id, b.name]),
    );
    const userName = new Map<string, string>(
      users.map((u) => [u.id, u.username]),
    );
    return batches.map((b) => ({
      id: b.id,
      branchId: b.branchId,
      branchName: branchName.get(b.branchId) ?? null,
      sourceSystem: b.sourceSystem,
      fileName: b.fileName,
      dateFrom: b.dateFrom,
      dateTo: b.dateTo,
      orderCount: b.orderCount,
      totalAmount: Number(b.totalAmount),
      importedBy: b.importedBy,
      importedByName: userName.get(b.importedBy) ?? null,
      createdAt: b.createdAt,
    }));
  }

  // Removes every order an upload created. Refused once anyone has acted on
  // one of those orders (a payment change, a delete request or an edit), so
  // undoing never throws away work done after the import.
  async undoBatch(id: string): Promise<{ deletedOrders: number }> {
    const batch = await this.dataSource
      .getRepository(SalesImportBatch)
      .findOne({ where: { id } });
    if (!batch) throw new NotFoundException('That import does not exist');
    const orderIds = (
      await this.dataSource
        .getRepository(Order)
        .find({ select: { id: true }, where: { importBatchId: id } })
    ).map((o) => o.id);

    for (let i = 0; i < orderIds.length; i += 1000) {
      const ids = In(orderIds.slice(i, i + 1000));
      const [payments, deletes, edits] = await Promise.all([
        this.dataSource
          .getRepository(PaymentChangeRequest)
          .count({ where: { orderId: ids } }),
        this.dataSource
          .getRepository(OrderDeleteRequest)
          .count({ where: { orderId: ids } }),
        this.dataSource
          .getRepository(OrderEditHistory)
          .count({ where: { orderId: ids } }),
      ]);
      if (payments + deletes + edits > 0) {
        throw new ConflictException(
          'Some of these orders have been changed since the import (payment change, delete request or edit), so the import cannot be undone.',
        );
      }
    }

    await this.dataSource.transaction(async (m) => {
      for (let i = 0; i < orderIds.length; i += 1000) {
        const ids = In(orderIds.slice(i, i + 1000));
        await m.getRepository(OrderHistory).delete({ orderId: ids });
        await m.getRepository(OrderCompletion).delete({ orderId: ids });
      }
      await m.getRepository(Order).delete({ importBatchId: id });
      await m.getRepository(SalesImportBatch).delete({ id });
    });
    this.logger.log({
      message: 'Sales import undone',
      batchId: id,
      orders: orderIds.length,
    });
    return { deletedOrders: orderIds.length };
  }

  private async existingIds(ids: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    for (let i = 0; i < ids.length; i += 1000) {
      const rows = await this.dataSource.getRepository(Order).find({
        select: { externalId: true },
        where: { externalId: In(ids.slice(i, i + 1000)) },
      });
      rows.forEach((r) => found.add(r.externalId));
    }
    return found;
  }

  private countTiffinOrders(
    branchId: string,
    dateFrom: string,
    dateTo: string,
  ): Promise<number> {
    const start = dhakaMoment(dateFrom, '00:00');
    const end = new Date(dhakaMoment(dateTo, '23:59').getTime() + 59_999);
    return this.dataSource.getRepository(Order).count({
      where: {
        branchId,
        importBatchId: IsNull(),
        archivedAt: IsNull(),
        createdAt: Between(start, end),
      },
    });
  }
}
