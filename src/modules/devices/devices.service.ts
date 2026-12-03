import { Injectable } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum';
import { AlertLevelConfig } from '../settings/alert-levels';
import { AlertLevelsService } from '../settings/alert-levels.service';
import { DevicesRepository } from './devices.repository';

@Injectable()
export class DevicesService {
  constructor(
    private readonly repo: DevicesRepository,
    private readonly alertLevels: AlertLevelsService,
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

  /** The alert ladder in force — read by tiffinbd-notification once per order. */
  async getAlertLadder(): Promise<AlertLevelConfig[]> {
    return this.alertLevels.getLevels();
  }

  /**
   * Devices for one step of the alert ladder.
   *
   *   level = "1".."n-1"  the roles on that (non-final) level
   *   level = "all"       every non-final level together — the audience for the
   *                       STOP push, so anyone who may have been told to ring is
   *                       also told to stop (same reasoning as ADR-015)
   *   level = "final"     the final escalation level's roles
   *
   * `branchId` scopes outlet-bound roles to one outlet; it is not needed for
   * "final", whose roles are never outlet-bound.
   */
  async getTokensForLevel(branchId: string | null, level: string): Promise<string[]> {
    const ladder = await this.alertLevels.getLevels();
    const nonFinal = ladder.slice(0, -1);

    let roles: UserRole[];
    if (level === 'final') {
      roles = ladder[ladder.length - 1].roles;
    } else if (level === 'all') {
      roles = [...new Set(nonFinal.flatMap((l) => l.roles))];
    } else {
      const n = Number(level);
      if (!Number.isInteger(n) || n < 1 || n > nonFinal.length) {
        throw new BadRequestException(
          `level must be "all", "final" or a number from 1 to ${nonFinal.length}`,
        );
      }
      roles = nonFinal[n - 1].roles;
    }

    return this.repo.findTokensForRoles(branchId, roles);
  }

  async removeExpiredToken(fcmToken: string): Promise<void> {
    await this.repo.deleteByToken(fcmToken);
  }
}
