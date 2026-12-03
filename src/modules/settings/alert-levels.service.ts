import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  AlertLevelConfig,
  DEFAULT_ALERT_LEVELS,
  MAX_TOTAL_WINDOW_SECONDS,
  parseRoles,
  totalWindowSeconds,
  validateAlertLevels,
} from './alert-levels';
import { UpdateAlertLevelsDto } from './dto/update-alert-levels.dto';
import { AlertLevel } from './entities/alert-level.entity';

export interface AlertLevelsView {
  levels: AlertLevelConfig[];
  /** Seconds from the order arriving until the final escalation. */
  totalWindowSeconds: number;
  maxTotalWindowSeconds: number;
  /** True while nothing has been saved, i.e. the built-in ladder is in force. */
  isDefault: boolean;
  updatedAt: Date | null;
}

const cloneDefaults = (): AlertLevelConfig[] =>
  DEFAULT_ALERT_LEVELS.map((l) => ({ ...l, roles: [...l.roles] }));

@Injectable()
export class AlertLevelsService {
  private readonly logger = new Logger(AlertLevelsService.name);

  constructor(
    @InjectRepository(AlertLevel)
    private readonly repo: Repository<AlertLevel>,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * The ladder in force. Falls back to the built-in default when nothing is
   * saved, and ALSO when what is saved does not pass validation (a hand-edited
   * row, a role that no longer exists). Failing to the default is deliberate:
   * the alternative is an order that alerts nobody, which is the one outcome
   * this system must never produce.
   */
  async getLevels(): Promise<AlertLevelConfig[]> {
    const rows = await this.repo.find({ order: { level: 'ASC' } });
    if (rows.length === 0) return cloneDefaults();

    const levels: AlertLevelConfig[] = rows.map((r, i) => ({
      level: i + 1,
      roles: parseRoles(r.roles),
      waitSeconds: r.waitSeconds,
      keepPreviousRinging: !!r.keepPreviousRinging,
    }));

    const errors = validateAlertLevels(levels);
    if (errors.length > 0) {
      this.logger.error(
        `Saved alert levels are invalid (${errors.join('; ')}) — using the default ladder instead`,
      );
      return cloneDefaults();
    }
    return levels;
  }

  async getView(): Promise<AlertLevelsView> {
    const rows = await this.repo.find({ order: { level: 'ASC' } });
    const levels = await this.getLevels();
    return {
      levels,
      totalWindowSeconds: totalWindowSeconds(levels),
      maxTotalWindowSeconds: MAX_TOTAL_WINDOW_SECONDS,
      isDefault: rows.length === 0,
      updatedAt: rows.length > 0 ? rows[0].updatedAt : null,
    };
  }

  /** Replace the whole ladder. Rejects with every problem found, or saves it. */
  async update(dto: UpdateAlertLevelsDto, actorId: string): Promise<AlertLevelsView> {
    const last = dto.levels.length - 1;
    const levels: AlertLevelConfig[] = dto.levels.map((l, i) => ({
      level: i + 1,
      roles: [...l.roles],
      // The final level has nothing to wait for, and level 1 has nothing
      // earlier to keep ringing — normalise both so stored rows are canonical.
      waitSeconds: i === last ? 0 : l.waitSeconds,
      keepPreviousRinging: i === 0 ? true : l.keepPreviousRinging,
    }));

    const errors = validateAlertLevels(levels);
    if (errors.length > 0) throw new BadRequestException(errors);

    await this.dataSource.transaction(async (m) => {
      await m.createQueryBuilder().delete().from(AlertLevel).execute();
      await m.save(
        AlertLevel,
        levels.map((l) =>
          m.create(AlertLevel, {
            level: l.level,
            roles: JSON.stringify(l.roles),
            waitSeconds: l.waitSeconds,
            keepPreviousRinging: l.keepPreviousRinging,
            updatedBy: actorId,
          }),
        ),
      );
    });

    return this.getView();
  }
}
