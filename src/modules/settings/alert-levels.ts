import { UserRole } from '../../common/enums/user-role.enum';
import { BRANCH_BOUND_ROLES } from '../../common/permissions/permission-catalog';

/**
 * The alert ladder: who is alerted for a new order, in what order, and how long
 * each step waits before the next one.
 *
 *   level 1      alerted the moment the order arrives
 *   level 2..n-1 alerted if the order is still unaccepted after the previous
 *                level's wait
 *   last level   the final escalation: the order is marked ESCALATED and these
 *                roles get the escalation alarm. Its wait is always 0.
 *
 * Which roles a level reaches, not which outlet, is the only scope setting:
 * outlet-bound roles (BRANCH_MANAGER, STAFF) are alerted for their own outlet,
 * every other role is branchless and is alerted for all outlets. That already
 * holds in the device lookup, so the ladder does not repeat it as a setting.
 */
export interface AlertLevelConfig {
  /** 1-based; always equal to the position in the list. */
  level: number;
  roles: UserRole[];
  /** Seconds this level waits before the next one. 0 on the final level. */
  waitSeconds: number;
  /**
   * When this level is alerted, do the earlier levels keep ringing (true) or
   * stop (false). Meaningless on level 1.
   */
  keepPreviousRinging: boolean;
}

export const MAX_LEVELS = 5;
export const MIN_WAIT_SECONDS = 5;

/**
 * Longest total time (sum of every non-final wait) a ladder may run.
 *
 * The app's own fallback ring (FALLBACK_RING_MS in OrderAlarmService.ts, 60s)
 * is what stops the alarm on paths that carry no server-supplied duration —
 * the live socket, a notification tap, a cold start. A ladder longer than that
 * would silence those phones while the order is still waiting. Raising this
 * means raising that constant and shipping a new APK first.
 */
export const MAX_TOTAL_WINDOW_SECONDS = 60;

/**
 * Roles that must be on level 1. Both outlet roles, always: an order that no
 * outlet device is told about is the one failure this whole system exists to
 * prevent. The dashboard shows these locked on.
 */
export const LEVEL_ONE_REQUIRED_ROLES: UserRole[] = [...BRANCH_BOUND_ROLES];

/**
 * Today's behaviour, used whenever nothing has been saved. Deliberately the
 * exact pre-ladder schedule (30s threshold, 20s retry interval, 2 retries =
 * 50s) so the migration changes nothing until the Super Admin edits it:
 * outlet staff and the Manager are alerted, re-alerted once after 30s, and the
 * oversight roles are told when the order escalates at 50s.
 */
export const DEFAULT_ALERT_LEVELS: AlertLevelConfig[] = [
  {
    level: 1,
    roles: [UserRole.BRANCH_MANAGER, UserRole.STAFF, UserRole.MANAGER],
    waitSeconds: 30,
    keepPreviousRinging: true,
  },
  {
    level: 2,
    roles: [UserRole.BRANCH_MANAGER, UserRole.STAFF, UserRole.MANAGER],
    waitSeconds: 20,
    keepPreviousRinging: true,
  },
  {
    level: 3,
    roles: [UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.BUSINESS_HEAD],
    waitSeconds: 0,
    keepPreviousRinging: true,
  },
];

/** Time from the order arriving until the final escalation. */
export function totalWindowSeconds(levels: AlertLevelConfig[]): number {
  return levels.slice(0, -1).reduce((sum, l) => sum + l.waitSeconds, 0);
}

/** Roles split by how a device is matched: to one outlet, or to every outlet. */
export function splitRolesByScope(roles: UserRole[]): {
  branchBound: UserRole[];
  global: UserRole[];
} {
  return {
    branchBound: roles.filter((r) => BRANCH_BOUND_ROLES.includes(r)),
    global: roles.filter((r) => !BRANCH_BOUND_ROLES.includes(r)),
  };
}

/** Parse a stored roles column; unknown values are dropped, never thrown on. */
export function parseRoles(raw: string | null | undefined): UserRole[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = new Set<string>(Object.values(UserRole));
    return parsed.filter((r): r is UserRole => typeof r === 'string' && valid.has(r));
  } catch {
    return [];
  }
}

/**
 * Check a ladder. Returns every problem found, so the dashboard can show them
 * all at once; an empty array means the ladder is safe to save.
 */
export function validateAlertLevels(levels: AlertLevelConfig[]): string[] {
  const errors: string[] = [];

  if (levels.length < 2) {
    errors.push('Add at least two levels: one to alert, and the final escalation.');
  }
  if (levels.length > MAX_LEVELS) {
    errors.push(`At most ${MAX_LEVELS} levels are allowed.`);
  }
  if (levels.length === 0) return errors;

  const validRoles = new Set<string>(Object.values(UserRole));
  const last = levels.length - 1;

  levels.forEach((l, i) => {
    const name = i === last && levels.length > 1 ? 'The final level' : `Level ${i + 1}`;

    if (l.roles.length === 0) {
      errors.push(`${name} needs at least one role.`);
    }
    if (new Set(l.roles).size !== l.roles.length) {
      errors.push(`${name} lists a role more than once.`);
    }
    for (const r of l.roles) {
      if (!validRoles.has(r)) errors.push(`${name} has an unknown role "${r}".`);
    }

    if (i < last) {
      if (!Number.isInteger(l.waitSeconds) || l.waitSeconds < MIN_WAIT_SECONDS) {
        errors.push(`${name} must wait at least ${MIN_WAIT_SECONDS} seconds.`);
      }
    }
  });

  const missing = LEVEL_ONE_REQUIRED_ROLES.filter((r) => !levels[0].roles.includes(r));
  if (missing.length > 0) {
    errors.push(
      `Level 1 must always include outlet staff (${missing.join(', ')} missing).`,
    );
  }

  if (levels.length > 1) {
    const outletInFinal = levels[last].roles.filter((r) => BRANCH_BOUND_ROLES.includes(r));
    if (outletInFinal.length > 0) {
      errors.push(
        'The final level cannot include outlet roles; the escalation alert is not tied to one outlet.',
      );
    }
  }

  const total = totalWindowSeconds(levels);
  if (total > MAX_TOTAL_WINDOW_SECONDS) {
    errors.push(
      `The levels add up to ${total} seconds before escalation; the most allowed is ${MAX_TOTAL_WINDOW_SECONDS}.`,
    );
  }

  return errors;
}
