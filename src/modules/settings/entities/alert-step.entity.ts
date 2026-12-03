import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export type AlertStage = 'NEW_ORDER' | 'ESCALATION' | 'ACCEPT';

// One row of the alarm configuration (see settings/alert-config.ts). The whole
// configuration is replaced together when the Super Admin saves, so rows never
// disagree with each other. An empty table means the built-in default, i.e.
// today's behaviour.
//
//   stage NEW_ORDER   exactly one row (position 1): the roles that ring when an
//                     order arrives; wait_seconds is how long it rings before it
//                     escalates.
//   stage ESCALATION  one row per step, position 1..n in the order they are
//                     alarmed; wait_seconds is the wait before the next step
//                     (0 on the last).
//   stage ACCEPT      exactly one row (position 1): the roles that may accept an
//                     escalated order; only_once_alarmed says whether a role may
//                     do so only after the escalation chain has alarmed it.
@Entity('alert_steps')
export class AlertStep {
  @PrimaryColumn({ type: 'varchar', length: 12 })
  stage: AlertStage;

  @PrimaryColumn({ type: 'int' })
  position: number;

  // JSON array of UserRole values, e.g. '["STAFF","MANAGER"]'. A text column
  // holding JSON, like manual_order_config.vatExcludedSources, rather than a
  // MySQL JSON column.
  @Column({ type: 'text' })
  roles: string;

  @Column({ name: 'wait_seconds', type: 'int', default: 0 })
  waitSeconds: number;

  // Only meaningful on the ACCEPT row.
  @Column({ name: 'only_once_alarmed', type: 'boolean', default: false })
  onlyOnceAlarmed: boolean;

  @Column({ name: 'updated_by', type: 'varchar', length: 36, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
