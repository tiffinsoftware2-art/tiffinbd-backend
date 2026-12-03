import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  AlertConfig,
  DEFAULT_ALERT_CONFIG,
  MAX_ESCALATE_AFTER_SECONDS,
  parseRoles,
  validateAlertConfig,
} from './alert-config';
import { UpdateAlertConfigDto } from './dto/update-alert-config.dto';
import { AlertStep } from './entities/alert-step.entity';

export interface AlertConfigView extends AlertConfig {
  /** True while nothing has been saved, i.e. the built-in default is in force. */
  isDefault: boolean;
  maxEscalateAfterSeconds: number;
  updatedAt: Date | null;
}

const cloneDefaultAccept = (): AlertConfig['escalationAccept'] => ({
  roles: [...DEFAULT_ALERT_CONFIG.escalationAccept.roles],
  onlyOnceAlarmed: DEFAULT_ALERT_CONFIG.escalationAccept.onlyOnceAlarmed,
});

const cloneDefault = (): AlertConfig => ({
  newOrder: { ...DEFAULT_ALERT_CONFIG.newOrder, roles: [...DEFAULT_ALERT_CONFIG.newOrder.roles] },
  escalation: DEFAULT_ALERT_CONFIG.escalation.map((s) => ({ ...s, roles: [...s.roles] })),
  escalationAccept: cloneDefaultAccept(),
});

@Injectable()
export class AlertConfigService {
  private readonly logger = new Logger(AlertConfigService.name);

  constructor(
    @InjectRepository(AlertStep)
    private readonly repo: Repository<AlertStep>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * The configuration in force. Falls back to the built-in default when nothing
   * is saved, and ALSO when what is saved does not pass validation (a hand-edited
   * row, a role that no longer exists). Failing to the default is deliberate: the
   * alternative is an order that alarms nobody, which is the one outcome this
   * system must never produce.
   */
  async getConfig(): Promise<AlertConfig> {
    return (await this.load()).config;
  }

  async getView(): Promise<AlertConfigView> {
    const { config, isDefault, updatedAt } = await this.load();
    return {
      ...config,
      isDefault,
      maxEscalateAfterSeconds: MAX_ESCALATE_AFTER_SECONDS,
      updatedAt,
    };
  }

  private async load(): Promise<{ config: AlertConfig; isDefault: boolean; updatedAt: Date | null }> {
    const rows = await this.repo.find({ order: { position: 'ASC' } });
    if (rows.length === 0) return { config: cloneDefault(), isDefault: true, updatedAt: null };

    const stage1 = rows.find((r) => r.stage === 'NEW_ORDER');
    const steps = rows.filter((r) => r.stage === 'ESCALATION');
    // A configuration saved before accepting was configurable has no ACCEPT row;
    // it simply takes the default rather than counting as invalid.
    const acceptRow = rows.find((r) => r.stage === 'ACCEPT');
    const config: AlertConfig = {
      newOrder: {
        roles: parseRoles(stage1?.roles),
        escalateAfterSeconds: stage1?.waitSeconds ?? 0,
      },
      escalation: steps.map((r) => ({ roles: parseRoles(r.roles), waitSeconds: r.waitSeconds })),
      escalationAccept: acceptRow
        ? { roles: parseRoles(acceptRow.roles), onlyOnceAlarmed: !!acceptRow.onlyOnceAlarmed }
        : cloneDefaultAccept(),
    };

    const errors = validateAlertConfig(config);
    if (errors.length > 0) {
      this.logger.error(
        `Saved alert configuration is invalid (${errors.join('; ')}) — using the default instead`,
      );
      return { config: cloneDefault(), isDefault: true, updatedAt: null };
    }
    return { config, isDefault: false, updatedAt: rows[0].updatedAt };
  }

  /** Replace the whole configuration. Rejects with every problem found, or saves it. */
  async update(dto: UpdateAlertConfigDto, actorId: string): Promise<AlertConfigView> {
    const last = dto.escalation.length - 1;
    // Left out by an older dashboard: keep what is in force now.
    const keptAccept = dto.escalationAccept ? null : (await this.load()).config.escalationAccept;
    const config: AlertConfig = {
      newOrder: {
        roles: [...dto.newOrder.roles],
        escalateAfterSeconds: dto.newOrder.escalateAfterSeconds,
      },
      // The last step has nothing to wait for — normalise it so stored rows are
      // canonical.
      escalation: dto.escalation.map((s, i) => ({
        roles: [...s.roles],
        waitSeconds: i === last ? 0 : s.waitSeconds,
      })),
      escalationAccept: dto.escalationAccept
        ? { roles: [...dto.escalationAccept.roles], onlyOnceAlarmed: dto.escalationAccept.onlyOnceAlarmed }
        : keptAccept!,
    };

    const errors = validateAlertConfig(config);
    if (errors.length > 0) throw new BadRequestException(errors);

    await this.dataSource.transaction(async (m) => {
      await m.createQueryBuilder().delete().from(AlertStep).execute();
      const rows = [
        m.create(AlertStep, {
          stage: 'NEW_ORDER',
          position: 1,
          roles: JSON.stringify(config.newOrder.roles),
          waitSeconds: config.newOrder.escalateAfterSeconds,
          updatedBy: actorId,
        }),
        m.create(AlertStep, {
          stage: 'ACCEPT',
          position: 1,
          roles: JSON.stringify(config.escalationAccept.roles),
          waitSeconds: 0,
          onlyOnceAlarmed: config.escalationAccept.onlyOnceAlarmed,
          updatedBy: actorId,
        }),
        ...config.escalation.map((s, i) =>
          m.create(AlertStep, {
            stage: 'ESCALATION',
            position: i + 1,
            roles: JSON.stringify(s.roles),
            waitSeconds: s.waitSeconds,
            updatedBy: actorId,
          }),
        ),
      ];
      await m.save(AlertStep, rows);
    });

    return this.getView();
  }
}
