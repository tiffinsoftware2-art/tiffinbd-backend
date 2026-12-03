import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { UserRole } from '../../../common/enums/user-role.enum';
import { MAX_LEVELS } from '../alert-levels';

export class AlertLevelDto {
  @IsArray()
  @IsIn(Object.values(UserRole), { each: true })
  roles: UserRole[];

  // Business rules (minimum wait, total window) live in validateAlertLevels,
  // not here, so the dashboard gets one complete list of problems back. This
  // only rules out values that are the wrong type altogether.
  @IsInt()
  @Min(0)
  @Max(3600)
  waitSeconds: number;

  @IsBoolean()
  keepPreviousRinging: boolean;
}

// Full replace, like every other settings section: the page submits the whole
// ladder with one Save. A level's number is its position in this array.
export class UpdateAlertLevelsDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(MAX_LEVELS)
  @ValidateNested({ each: true })
  @Type(() => AlertLevelDto)
  levels: AlertLevelDto[];
}
