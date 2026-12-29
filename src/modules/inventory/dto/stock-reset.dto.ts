import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  Equals,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { StockResetAction } from '../entities/stock-reset.entities';

// RETURN only: how much of one item to take back from one outlet.
export class StockReturnLineDto {
  @IsUUID()
  item_id: string;

  @IsUUID()
  branch_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;
}

// What to reset. "All" always has to be said out loud (all_items /
// all_outlets), so a missing list can never mean "everything".
export class StockResetPlanDto {
  @IsEnum(StockResetAction)
  action: StockResetAction;

  @IsOptional()
  @IsBoolean()
  all_items?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @IsUUID(undefined, { each: true })
  item_ids?: string[];

  @IsOptional()
  @IsBoolean()
  all_outlets?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  branch_ids?: string[];

  // ZERO only.
  @IsOptional()
  @IsBoolean()
  central?: boolean;

  @IsOptional()
  @IsBoolean()
  kitchen?: boolean;

  // RETURN only: exact amounts, instead of everything the outlets have.
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => StockReturnLineDto)
  lines?: StockReturnLineDto[];
}

export class ApplyStockResetDto extends StockResetPlanDto {
  @Equals('RESET', { message: 'Type RESET to confirm.' })
  confirm: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
