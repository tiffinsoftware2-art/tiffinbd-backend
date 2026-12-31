import {
  ArrayMaxSize,
  ArrayNotEmpty,
  Equals,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';

// What to delete. Every part has to be asked for, so an empty request can
// never mean "everything".
export class InventoryWipeDto {
  // Purchases, stock everywhere, and every transfer / kitchen / reset record.
  @IsOptional()
  @IsBoolean()
  stock?: boolean;

  // Core items and Central Kitchen recipes, also where menus and outlets use
  // them.
  @IsOptional()
  @IsBoolean()
  recipes?: boolean;

  // The item list itself. Needs both of the others.
  @IsOptional()
  @IsBoolean()
  items?: boolean;

  @Equals('DELETE ALL', { message: 'Type DELETE ALL to confirm.' })
  confirm: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Purchases to choose from: bought in this period (Dhaka days, inclusive).
export class WipePurchaseListDto {
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date like 2026-12-31' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date like 2026-12-31' })
  to?: string;
}

export class DeletePurchasesDto {
  @IsArray()
  @ArrayNotEmpty({ message: 'Choose at least one purchase.' })
  @ArrayMaxSize(500, { message: 'Delete at most 500 purchases at a time.' })
  @IsUUID(undefined, { each: true })
  ids: string[];

  @Equals('DELETE', { message: 'Type DELETE to confirm.' })
  confirm: string;
}
