import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';

// One part of a menu item: how many of a core item.
export class MenuComponentDto {
  @IsUUID()
  core_item_id: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;
}

// Replaces a menu item's whole list of parts. An empty list clears it.
export class SetMenuComponentsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MenuComponentDto)
  components: MenuComponentDto[];
}
