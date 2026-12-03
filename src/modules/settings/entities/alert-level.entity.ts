import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

// One step of the alert ladder (see settings/alert-levels.ts). The whole ladder
// is replaced together when the Super Admin saves, so rows never disagree with
// each other. An empty table means the default ladder, i.e. today's behaviour.
@Entity('alert_levels')
export class AlertLevel {
  // 1-based position in the ladder; the last row is the final escalation.
  @PrimaryColumn({ type: 'int' })
  level: number;

  // JSON array of UserRole values, e.g. '["STAFF","MANAGER"]'. A text column
  // holding JSON, like manual_order_config.vatExcludedSources and
  // escalation_config.recipients, rather than a MySQL JSON column.
  @Column({ type: 'text' })
  roles: string;

  @Column({ name: 'wait_seconds', type: 'int', default: 0 })
  waitSeconds: number;

  @Column({ name: 'keep_previous_ringing', type: 'boolean', default: true })
  keepPreviousRinging: boolean;

  @Column({ name: 'updated_by', type: 'varchar', length: 36, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
