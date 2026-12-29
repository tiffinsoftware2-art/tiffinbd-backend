import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

// branch_id: required for all-branch job titles; ignored for Branch Manager /
// Staff (always their own outlet).

export class SetOutletLevelDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsUUID()
  item_id: string;

  // At or below this the item is low at the outlet.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  min_quantity: number;

  // How much to ask for when low (ROQ). Empty = enough to reach the minimum.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  reorder_quantity?: number | null;
}

export class CreateRefillDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  // Who to ask. Empty = final products from the Central Kitchen, raw items
  // from the central store.
  @IsOptional()
  @IsIn(['CENTRAL', 'KITCHEN'])
  source?: 'CENTRAL' | 'KITCHEN';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Fulfil (optionally send a different quantity) or reject, with a note.
export class HandleRefillDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
