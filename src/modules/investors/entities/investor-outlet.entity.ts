import { Column, Entity, PrimaryColumn } from 'typeorm';

// Which outlets an investor has invested in — the only outlets their portal
// shows. No rows = they see nothing.
@Entity('investor_outlets')
export class InvestorOutlet {
  @PrimaryColumn({ length: 36 })
  investor_id: string;

  @PrimaryColumn({ length: 36 })
  branch_id: string;
}
