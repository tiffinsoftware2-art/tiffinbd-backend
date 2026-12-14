import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import {
  BRANCH_BOUND_ROLES,
  PermissionLevel,
} from '../../common/permissions/permission-catalog';
import { toDhakaDateStr } from '../../common/utils/dhaka-time';
import { Audit } from '../audit/audit.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { ProfitService } from './profit.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

@Controller('api/v1/profit')
@Permission('profit', PermissionLevel.VIEW)
export class ProfitController {
  constructor(private readonly profit: ProfitService) {}

  @Get()
  get(
    @CurrentUser() user: JwtPayload,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('branchId') branchId?: string,
  ) {
    const today = toDhakaDateStr();
    const from = dateFrom && DATE.test(dateFrom) ? dateFrom : today;
    const to = dateTo && DATE.test(dateTo) ? dateTo : today;
    // Branch Manager and Staff only ever see their own branch.
    const branch = BRANCH_BOUND_ROLES.includes(user.role)
      ? user.branchId
      : branchId || null;
    return this.profit.report({ from, to, branchId: branch ?? null });
  }

  // Set one platform's commission %. Needs Edit on Profit.
  @Audit('PROFIT_COMMISSION_UPDATE', 'profit')
  @Put('commissions')
  @Permission('profit', PermissionLevel.EDIT)
  setCommission(@Body() body: { platform?: string; percent?: number }) {
    return this.profit.setCommission(
      String(body?.platform ?? ''),
      Number(body?.percent),
    );
  }
}
