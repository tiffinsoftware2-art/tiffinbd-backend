import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

// One uploaded file of old sales. Every order it created carries this id in
// orders.importBatchId, so the whole upload can be undone in one step.
@Entity('sales_import_batches')
@Index('IDX_sales_import_batches_branch', ['branchId'])
export class SalesImportBatch {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Column({ name: 'branch_id', type: 'varchar', length: 36 })
  branchId: string;

  // Where the sales came from, e.g. CHILLYPOS.
  @Column({ name: 'source_system', type: 'varchar', length: 30 })
  sourceSystem: string;

  @Column({ name: 'file_name', type: 'varchar', length: 255 })
  fileName: string;

  // First and last order date in the file (Bangladesh calendar days).
  @Column({ name: 'date_from', type: 'date' })
  dateFrom: string;

  @Column({ name: 'date_to', type: 'date' })
  dateTo: string;

  @Column({ name: 'order_count', type: 'int' })
  orderCount: number;

  @Column({ name: 'total_amount', type: 'decimal', precision: 14, scale: 2 })
  totalAmount: number;

  @Column({ name: 'imported_by', type: 'varchar', length: 36 })
  importedBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
