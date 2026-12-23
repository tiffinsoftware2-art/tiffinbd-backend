import { Type } from 'class-transformer';
import {
  Matches,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

// ── Units ──────────────────────────────────────────────────────────────────

export class CreateInventoryUnitDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  name: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  default_quantity: number;
}

export class UpdateInventoryUnitDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  name?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  default_quantity?: number;
}

// ── Categories ─────────────────────────────────────────────────────────────

export class CreateInventoryCategoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;
}

export class UpdateInventoryCategoryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;
}

// ── Items ──────────────────────────────────────────────────────────────────

export class CreateInventoryItemDto {
  // Optional item code (letters, numbers, - and _). Blank = next T- number.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/, {
    message: 'Code: up to 20 letters, numbers, - or _',
  })
  code?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  // Every new item is added under a category.
  @IsUUID()
  category_id: string;

  // Optional: this item's own default quantity. Left out = the unit's.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  default_quantity?: number;

  @IsUUID()
  unit_id: string;

  // Price for the unit's default quantity.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  default_price?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
  // Optional second unit (null clears it) and how many of it make one of the
  // item's own unit, e.g. 57 for "1 pcs = 57 gm".
  @IsOptional()
  @IsUUID()
  alt_unit_id?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001)
  alt_per_base?: number | null;
}

export class UpdateInventoryItemDto {
  // Optional item code (letters, numbers, - and _). Changes the item's code.
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/, {
    message: 'Code: up to 20 letters, numbers, - or _',
  })
  code?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsUUID()
  unit_id?: string;

  @IsOptional()
  @IsUUID()
  category_id?: string;

  // null = go back to the unit's default quantity.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  default_quantity?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  default_price?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  // Central store reorder level / quantity (ROL / ROQ). null clears.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  reorder_level?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  reorder_quantity?: number | null;
  // Optional second unit (null clears it) and how many of it make one of the
  // item's own unit, e.g. 57 for "1 pcs = 57 gm".
  @IsOptional()
  @IsUUID()
  alt_unit_id?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001)
  alt_per_base?: number | null;
}

// ── Purchases ──────────────────────────────────────────────────────────────

// quantity / total_price may be left out: the item's defaults are used (the
// price scaled to the quantity).
export class CreateInventoryPurchaseDto {
  @IsUUID()
  item_id: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;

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

  // ISO date or date-time. Default: now.
  @IsOptional()
  @IsDateString()
  purchased_at?: string;
}

export class UpdateInventoryPurchaseDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  total_price?: number;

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
  purchased_at?: string;
}

// ── Transfers (central → outlet) ───────────────────────────────────────────

export class TransferLineDto {
  @IsUUID()
  branch_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;
}

// One item sent to one or more outlets in a single go.
export class CreateInventoryTransferDto {
  @IsUUID()
  item_id: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => TransferLineDto)
  lines: TransferLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  // ISO date or date-time. Default: now.
  @IsOptional()
  @IsDateString()
  transferred_at?: string;

  // Price for the item's default quantity (e.g. ৳350 per 1000 gm). Default:
  // the item's default price. Sets each line's value.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number;

  // Also save `price` as the item's new default price.
  @IsOptional()
  @IsBoolean()
  update_default_price?: boolean;
}

export class UpdateInventoryTransferDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsDateString()
  transferred_at?: string;
}
