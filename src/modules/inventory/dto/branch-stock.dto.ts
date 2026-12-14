import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

// branch_id: required for Admin and other all-branch job titles; ignored for
// Branch Manager / Staff, who always act on their own branch.

export class BranchPurchaseDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  // What the branch paid. Default: the item's default price scaled to the
  // quantity.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  total_price?: number;

  // Invoice no. Left blank = the purchase date as DDMMYYYY.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  invoice_no?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsDateString()
  occurred_at?: string;
}

export class BranchUsageDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsDateString()
  occurred_at?: string;
}

// A stock count: the branch counted what it really has; the stock is set to
// that number and the difference is recorded.
export class BranchCountDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  counted_quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Send stock from one outlet to another. branch_id = the sender (ignored for
// Branch Manager / Staff: always their own outlet).
export class OutletTransferDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsUUID()
  to_branch_id: string;

  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsDateString()
  transferred_at?: string;
}
