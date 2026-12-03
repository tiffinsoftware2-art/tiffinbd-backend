import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum';
import { OrderStatus } from './entities/order.entity';
import type { JwtPayload } from '../auth/auth.service';

const OUTLET_ROLES = new Set<UserRole>([UserRole.BRANCH_MANAGER, UserRole.STAFF]);

/**
 * Once an order has escalated, the outlet that missed it can do nothing with it —
 * no accept, complete, payment change, edit, add-on or delete request. It is
 * handled by the roles the Super Admin chose (see settings/alert-config.ts), and
 * the outlet gets the order back, as an ordinary accepted order, if one of them
 * accepts it.
 *
 * Reading an escalated order is not affected: this only guards changes.
 */
export function assertNotLockedByEscalation(
  order: { status: OrderStatus },
  actor: Pick<JwtPayload, 'role'>,
): void {
  if (order.status === OrderStatus.ESCALATED && OUTLET_ROLES.has(actor.role)) {
    throw new ForbiddenException(
      'This order has escalated. Only a Manager or above can handle it.',
    );
  }
}
