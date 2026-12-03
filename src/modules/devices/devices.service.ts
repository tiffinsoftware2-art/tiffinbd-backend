import { Injectable } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum';
import { AlertConfigService, AlertConfigView } from '../settings/alert-config.service';
import { DevicesRepository } from './devices.repository';

@Injectable()
export class DevicesService {
  constructor(
    private readonly repo: DevicesRepository,
    private readonly alertConfig: AlertConfigService,
  ) {}

  async register(
    userId: string,
    branchId: string | null,
    fcmToken: string,
  ): Promise<void> {
    await this.repo.upsertToken(userId, branchId, fcmToken);
  }

  async unregister(userId: string): Promise<void> {
    await this.repo.deleteByUserId(userId);
  }

  /**
   * Order-alert audience for a branch: that branch's devices plus the roles
   * alerted for every branch (ADR-020). Used for both the created push and the
   * stop push, which is what keeps the two symmetric.
   */
  async getOrderAlertTokens(branchId: string): Promise<string[]> {
    return this.repo.findOrderAlertTokens(branchId);
  }

  /** Escalation-alert audience — every active oversight role, all branches (ADR-020). */
  async getEscalationAlertTokens(): Promise<string[]> {
    return this.repo.findEscalationAlertTokens();
  }

  /** The alarm configuration in force — read by tiffinbd-notification once per order. */
  async getAlertConfig(): Promise<AlertConfigView> {
    return this.alertConfig.getView();
  }

  /**
   * Devices for a set of roles. The notification service sends the roles it
   * remembered for THIS order when it started, rather than asking for "whoever
   * is on step 2 today", so changing the configuration on the dashboard never
   * changes who is alarmed for an order that is already in flight.
   *
   * `branchId` scopes outlet-bound roles (BRANCH_MANAGER, STAFF) to one outlet;
   * every other role matches all outlets. Roles are checked against UserRole so
   * a typo is a 400, not a silently empty list.
   */
  async getTokensForRoles(roles: string[], branchId: string | null): Promise<string[]> {
    const valid = new Set<string>(Object.values(UserRole));
    const unknown = roles.filter((r) => !valid.has(r));
    if (roles.length === 0 || unknown.length > 0) {
      throw new BadRequestException(
        unknown.length > 0 ? `unknown role(s): ${unknown.join(', ')}` : 'roles must not be empty',
      );
    }
    return this.repo.findTokensForRoles(branchId, roles as UserRole[]);
  }

  async removeExpiredToken(fcmToken: string): Promise<void> {
    await this.repo.deleteByToken(fcmToken);
  }
}
