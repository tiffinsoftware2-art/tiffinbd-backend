import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsUUID,
  Min,
} from 'class-validator';

// branch_id: required for all-branch job titles; ignored for Branch Manager /
// Staff, who always act on their own branch.
export class AssignBranchCoreItemsDto {
  @IsOptional()
  @IsUUID()
  branch_id?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  core_item_ids: string[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  min_quantity?: number;
}

export class UpdateBranchCoreItemDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  min_quantity: number;
}
