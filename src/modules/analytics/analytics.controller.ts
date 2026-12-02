import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.service';
import { AnalyticsService } from './analytics.service';
import { toDhakaDateStr } from '../../common/utils/dhaka-time';
import { Permission } from '../../common/decorators/permission.decorator';
import {
  BRANCH_BOUND_ROLES,
  PermissionLevel,
} from '../../common/permissions/permission-catalog';

@Controller('api/v1/analytics')
@Permission('analytics', PermissionLevel.VIEW)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  get(
    @CurrentUser() user: JwtPayload,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('branchId') branchId?: string,
    @Query('branchIds') branchIds?: string,
  ) {
    const from = dateFrom ?? toDhakaDateStr();
    const to = dateTo ?? toDhakaDateStr();
    // Branch Manager and Staff only ever see their own branch — ignore any
    // supplied branchId(s).
    const isBranchManager = BRANCH_BOUND_ROLES.includes(user.role);
    const effectiveBranchId = isBranchManager
      ? user.branchId
      : (branchId ?? null);
    const effectiveBranchIds = isBranchManager
      ? null
      : branchIds
        ? branchIds
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
        : null;
    return this.analytics.getAnalytics(
      from,
      to,
      effectiveBranchId,
      effectiveBranchIds,
    );
  }
}
