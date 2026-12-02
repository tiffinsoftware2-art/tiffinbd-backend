import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { PermissionLevel } from '../../../common/permissions/permission-catalog';

// One toggle the Super Admin changed: this job title's level on this page.
// Only changed toggles are stored; a missing row means the default in
// permission-catalog.ts applies.
@Entity('role_permissions')
export class RolePermission {
  @PrimaryColumn({ type: 'varchar', length: 20 })
  role: string;

  @PrimaryColumn({ type: 'varchar', length: 40 })
  area: string;

  @Column({ type: 'enum', enum: PermissionLevel })
  level: PermissionLevel;

  @Column({ name: 'updated_by', type: 'varchar', length: 36, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
