import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { UserRole } from '../../../common/enums/user-role.enum';
import { MAX_ESCALATION_STEPS } from '../alert-config';

// Business rules (minimum waits, outlet roles, the 60s cap) live in
// validateAlertConfig, not here, so the dashboard gets one complete list of
// problems back. These only rule out values that are the wrong type altogether.

export class NewOrderDto {
  @IsArray()
  @IsIn(Object.values(UserRole), { each: true })
  roles: UserRole[];

  @IsInt()
  @Min(0)
  @Max(3600)
  escalateAfterSeconds: number;
}

export class EscalationStepDto {
  @IsArray()
  @IsIn(Object.values(UserRole), { each: true })
  roles: UserRole[];

  @IsInt()
  @Min(0)
  @Max(86400)
  waitSeconds: number;
}

export class EscalationAcceptDto {
  @IsArray()
  @IsIn(Object.values(UserRole), { each: true })
  roles: UserRole[];

  @IsBoolean()
  onlyOnceAlarmed: boolean;
}

// Full replace, like every other settings section: the page submits the whole
// configuration with one Save. A step's number is its position in the array.
export class UpdateAlertConfigDto {
  // @ValidateNested alone lets a missing section through, which would reach the
  // service as undefined and fail as a 500. @IsObject makes it a 400.
  @IsObject()
  @ValidateNested()
  @Type(() => NewOrderDto)
  newOrder: NewOrderDto;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ESCALATION_STEPS)
  @ValidateNested({ each: true })
  @Type(() => EscalationStepDto)
  escalation: EscalationStepDto[];

  // Optional so an older dashboard that does not know about it can still save:
  // when it is left out, the value already in force is kept.
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => EscalationAcceptDto)
  escalationAccept?: EscalationAcceptDto;
}
