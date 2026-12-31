import { Equals, IsBoolean, IsOptional } from 'class-validator';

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
