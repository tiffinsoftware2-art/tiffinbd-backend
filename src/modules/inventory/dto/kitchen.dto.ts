import { Type } from 'class-transformer';
import {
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

// One raw material in a final product's kitchen recipe (per batch).
export class KitchenRecipeLineDto {
  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;
}

export class CreateFinalProductDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @IsUUID()
  unit_id: string;

  // How much one batch makes, in the product's unit.
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  yield_quantity: number;

  @IsArray()
  @ArrayMinSize(1, {
    message: 'A final product needs a recipe with at least one raw material',
  })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => KitchenRecipeLineDto)
  recipe: KitchenRecipeLineDto[];
}

export class UpdateFinalProductDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsUUID()
  unit_id?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  yield_quantity?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, {
    message: 'A final product needs a recipe with at least one raw material',
  })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => KitchenRecipeLineDto)
  recipe?: KitchenRecipeLineDto[];
}

// Central → kitchen (raw materials).
export class KitchenReceiveDto {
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
  received_at?: string;
}

// Kitchen → central: raw materials that aren't needed there.
export class KitchenReturnLineDto {
  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;
}

export class KitchenReturnDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one item to send back.' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => KitchenReturnLineDto)
  lines: KitchenReturnLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

// Make `batches` of a final product.
export class KitchenProduceDto {
  @IsUUID()
  item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  batches: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsDateString()
  produced_at?: string;
}

export class KitchenSendLineDto {
  @IsUUID()
  branch_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;
}

// Kitchen → outlets (final products).
export class KitchenSendDto {
  @IsUUID()
  item_id: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => KitchenSendLineDto)
  lines: KitchenSendLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsDateString()
  transferred_at?: string;
}
