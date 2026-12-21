import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

// An investor's own login for the Investor Portal. Deliberately NOT a staff
// user: investors have no job title, can't open the staff dashboard, and their
// token is signed with a different key, so no staff endpoint accepts it.
@Entity('investors')
@Index('UQ_investors_username', ['username'], { unique: true })
export class Investor {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 100 })
  name: string;

  @Column({ length: 50 })
  username: string;

  @Column({ length: 255 })
  password_hash: string;

  // Switched off = cannot sign in (their token stops working at once).
  @Column({ default: true })
  is_active: boolean;

  @Column({ type: 'datetime', nullable: true })
  last_login_at: Date | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
