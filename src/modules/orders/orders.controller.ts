import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { InternalServiceTokenGuard } from '../../common/guards/internal-service-token.guard';
import { UserRole } from '../../common/enums/user-role.enum';
import type { JwtPayload } from '../auth/auth.service';
import { CreateManualOrderDto } from './dto/create-manual-order.dto';
import { UpdateManualOrderDto } from './dto/update-manual-order.dto';
import { OptionalPaymentDto, RecordPaymentDto } from './dto/payment.dto';
import { PaymentChangeService } from './payment-change.service';
import { OrderExportFilterDto, OrderFilterDto } from './dto/order-filter.dto';
import { SettleOrderDto } from './dto/settle-order.dto';
import {
  ArchiveOrderDto,
  CreateDeleteRequestDto,
  DeleteRequestFilterDto,
  RejectDeleteRequestDto,
} from './dto/order-delete.dto';
import { OrdersService } from './orders.service';
import { Audit } from '../audit/audit.decorator';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';

@Controller('api/v1/orders')
@Roles(UserRole.STAFF)
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly payments: PaymentChangeService,
  ) {}

  @Get()
  findAll(@Query() filters: OrderFilterDto, @CurrentUser() actor: JwtPayload) {
    return this.ordersService.findAll(filters, actor);
  }

  // Order Delete review queue — MUST be declared before @Get(':id') below,
  // otherwise Nest/Express would match "delete-requests" as an :id value.
  @Get('delete-requests')
  @Permission('delete_requests', PermissionLevel.VIEW)
  listDeleteRequests(@Query() filters: DeleteRequestFilterDto) {
    return this.ordersService.listDeleteRequests(filters.status);
  }

  // Order History XLSX export — MUST also be declared before @Get(':id')
  // below, same reason as delete-requests above. See order-history.md / ADR-009.
  @Get('export')
  async exportXlsx(
    @Query() filters: OrderExportFilterDto,
    @CurrentUser() actor: JwtPayload,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } = await this.ordersService.exportOrdersXlsx(
      filters,
      actor,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Audit('ORDER_MANUAL_CREATE', 'order')
  @Post('manual')
  @Permission('manual_order', PermissionLevel.EDIT)
  @HttpCode(HttpStatus.CREATED)
  createManual(
    @Body() dto: CreateManualOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.createManualOrder(dto, actor);
  }

  // Who may accept an escalated order — the roles the Super Admin chose, and
  // whether a role must first have been alarmed. Any signed-in user may read it:
  // the dashboard and the app use it to decide whether to show an Accept button
  // (the backend still enforces it). MUST be declared before @Get(':id').
  @Get('escalation-access')
  getEscalationAccess() {
    return this.ordersService.getEscalationAccess();
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() actor: JwtPayload) {
    return this.ordersService.findOne(id, actor);
  }

  @Audit('ORDER_MANUAL_UPDATE', 'order')
  @Patch('manual/:id')
  @Permission('manual_order', PermissionLevel.EDIT)
  @HttpCode(HttpStatus.OK)
  updateManual(
    @Param('id') id: string,
    @Body() dto: UpdateManualOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.updateManualOrder(id, dto, actor);
  }

  // Record an order's payment (Paid + method, or Due). Anyone working the
  // order can do it once while it is Pending; after that Admin+ only (others
  // send a payment change request). See payment-change.service.ts.
  @Audit('ORDER_PAYMENT_UPDATE', 'order')
  @Patch(':id/payment')
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  updatePayment(
    @Param('id') id: string,
    @Body() dto: RecordPaymentDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.payments.recordPayment(id, dto, actor);
  }

  @Audit('ORDER_ACCEPT', 'order')
  @Patch(':id/accept')
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  accept(@Param('id') id: string, @CurrentUser() actor: JwtPayload) {
    return this.ordersService.acceptOrder(id, actor);
  }

  @Audit('ORDER_ESCALATE', 'order')
  @Patch(':id/escalate')
  @Public()
  @UseGuards(InternalServiceTokenGuard)
  @HttpCode(HttpStatus.OK)
  escalate(@Param('id') id: string) {
    return this.ordersService.escalateOrder(id);
  }

  @Audit('ORDER_SETTLE', 'order')
  @Patch(':id/settle')
  @Roles(UserRole.MANAGER)
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  settle(
    @Param('id') id: string,
    @Body() dto: SettleOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.settleOrder(id, dto.actionTaken, actor, dto);
  }

  // Order Completion — see order-completion.md / ADR-011. No @Roles override
  // — reachable by any authenticated, branch-scoped role (STAFF via mobile,
  // BRANCH_MANAGER+ via dashboard), same shape as accept().
  @Audit('ORDER_COMPLETE', 'order')
  @Patch(':id/complete')
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  complete(
    @Param('id') id: string,
    @CurrentUser() actor: JwtPayload,
    @Body() dto: OptionalPaymentDto = {},
  ) {
    return this.ordersService.completeOrder(id, actor, dto);
  }

  // Super Admin only — puts a completed order back to not completed.
  @Audit('ORDER_UNCOMPLETE', 'order')
  @Patch(':id/uncomplete')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  uncomplete(@Param('id') id: string, @CurrentUser() actor: JwtPayload) {
    return this.ordersService.uncompleteOrder(id, actor);
  }

  // Order Delete — see order-delete.md / ADR-007.
  //
  // Anything that actually DELETES an order — archiving it directly, or
  // approving a delete request — is ADMIN / SUPER_ADMIN only. Everyone else
  // (MANAGER and BUSINESS_HEAD included) can only ASK, via POST
  // :id/delete-requests, which any role may call. This moves the line back up
  // from MANAGER (2026-07-15) to ADMIN, ADR-007's original split. Delete
  // requests are also invisible to everyone but ADMIN+: the review queue list
  // and approve/reject are all ADMIN. Restoring (unarchive) deletes nothing, so
  // it stays MANAGER+.
  @Audit('ORDER_ARCHIVE', 'order')
  @Post(':id/archive')
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  archive(
    @Param('id') id: string,
    @Body() dto: ArchiveOrderDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.archiveOrder(id, dto, actor);
  }

  @Audit('ORDER_UNARCHIVE', 'order')
  @Patch(':id/unarchive')
  @Roles(UserRole.MANAGER)
  @HttpCode(HttpStatus.OK)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  unarchive(@Param('id') id: string, @CurrentUser() actor: JwtPayload) {
    return this.ordersService.unarchiveOrder(id, actor);
  }

  @Audit('ORDER_DELETE_REQUEST', 'order')
  @Post(':id/delete-requests')
  @HttpCode(HttpStatus.CREATED)
  @Permission('orders', PermissionLevel.EDIT, { withRoles: true })
  createDeleteRequest(
    @Param('id') id: string,
    @Body() dto: CreateDeleteRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.createDeleteRequest(id, dto, actor);
  }

  @Audit('ORDER_DELETE_APPROVE', 'order_delete_request')
  @Patch('delete-requests/:id/approve')
  @Permission('delete_requests', PermissionLevel.EDIT)
  @HttpCode(HttpStatus.OK)
  approveDeleteRequest(
    @Param('id') id: string,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.approveDeleteRequest(id, actor);
  }

  @Audit('ORDER_DELETE_REJECT', 'order_delete_request')
  @Patch('delete-requests/:id/reject')
  @Permission('delete_requests', PermissionLevel.EDIT)
  @HttpCode(HttpStatus.OK)
  rejectDeleteRequest(
    @Param('id') id: string,
    @Body() dto: RejectDeleteRequestDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.ordersService.rejectDeleteRequest(id, dto, actor);
  }
}
