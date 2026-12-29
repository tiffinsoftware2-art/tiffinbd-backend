import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { ApplyStockResetDto, StockResetPlanDto } from './dto/stock-reset.dto';
import { StockResetService } from './stock-reset.service';

// Set stock to zero, or take it back from outlets. Super Admin only: this is
// a fixed job title rule, not a Permissions page toggle.
@Controller('api/v1/stock-reset')
@Roles(UserRole.SUPER_ADMIN)
export class StockResetController {
  constructor(private readonly resets: StockResetService) {}

  @Get('options')
  options() {
    return this.resets.options();
  }

  @Get('history')
  history() {
    return this.resets.history();
  }

  @Get('history/:id')
  details(@Param('id', ParseUUIDPipe) id: string) {
    return this.resets.details(id);
  }

  // What would change. Nothing is saved.
  @Audit('STOCK_RESET_PREVIEW', 'stock_reset')
  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: StockResetPlanDto) {
    return this.resets.preview(dto);
  }

  @Audit('STOCK_RESET', 'stock_reset')
  @Post('apply')
  apply(@CurrentUser() user: JwtPayload, @Body() dto: ApplyStockResetDto) {
    return this.resets.apply(dto, user.sub);
  }

  @Audit('STOCK_RESET_UNDO', 'stock_reset')
  @Post('history/:id/undo')
  @HttpCode(200)
  undo(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.resets.undo(id, user.sub);
  }
}
