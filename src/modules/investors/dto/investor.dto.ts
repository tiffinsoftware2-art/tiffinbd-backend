import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateInvestorDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,50}$/, {
    message: 'Username: 3-50 letters, numbers, . _ -',
  })
  username: string;
  @IsString() @MinLength(8) @MaxLength(100) password: string;
  @IsOptional() @IsArray() @IsString({ each: true }) branch_ids?: string[];
}

export class UpdateInvestorDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @IsOptional() @IsBoolean() is_active?: boolean;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(100) password?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) branch_ids?: string[];
}

export class InvestorLoginDto {
  @IsString() @MaxLength(50) username: string;
  @IsString() @MaxLength(100) password: string;
}

export class InvestorChangePasswordDto {
  @IsString() @MaxLength(100) current_password: string;
  @IsString() @MinLength(8) @MaxLength(100) new_password: string;
}
