import { UserRole } from '../../common/enums/user-role.enum';
import { BRANCH_BOUND_ROLES } from '../../common/permissions/permission-catalog';

/**
 * Who is alarmed, and in what order. Two stages, set by the Super Admin:
 *
 *   1. NEW ORDER — a group of roles that ring when an order arrives, and how
 *      long the order rings before it escalates.
 *   2. ESCALATION — once the order has escalated, an ordered chain of steps.
 *      Step 1 is alarmed straight away; if the escalated order is still not
 *      settled after that step's wait, step 2 is alarmed, and so on. The chain
 *      stops the moment the order is settled or accepted.
 *   3. ACCEPTING AN ESCALATED ORDER — which roles may accept it, and whether a
 *      role may do so only once the chain has alarmed it. Outlet roles can never
 *      accept, or do anything else with, an escalated order.
 *
 * Roles, not outlets, are the only scope: outlet-bound roles (BRANCH_MANAGER,
 * STAFF) ring for their own outlet; every other role is branchless and rings
 * for all outlets. The device lookup already works that way.
 */
export interface NewOrderConfig {
  roles: UserRole[];
  /** Seconds the new-order alarm rings before the order is escalated. */
  escalateAfterSeconds: number;
}

export interface EscalationStep {
  roles: UserRole[];
  /**
   * Seconds this step waits, with the escalated order still unsettled, before
   * the next step is alarmed. Always 0 on the last step.
   */
  waitSeconds: number;
}

export interface EscalationAcceptConfig {
  /** Roles that may accept an escalated order. SUPER_ADMIN is always among them. */
  roles: UserRole[];
  /**
   * When true, a role may accept only once the escalation chain has alarmed it —
   * if step 1 is the Manager, only the Manager can accept at first, and the Admin
   * only once step 2 has fired. When false, every chosen role may accept from the
   * moment the order escalates. Super Admin is never held back by this.
   */
  onlyOnceAlarmed: boolean;
}

export interface AlertConfig {
  newOrder: NewOrderConfig;
  escalation: EscalationStep[];
  escalationAccept: EscalationAcceptConfig;
}

/**
 * Bounds. The new-order alarm is capped at 60s because the app's own fallback
 * ring (FALLBACK_RING_MS in OrderAlarmService.ts) is what stops the alarm on
 * paths that carry no server-supplied duration — the live socket, a notification
 * tap, a cold start. A longer window would silence those phones while the order
 * still waits. Raising it means raising that constant and shipping an APK first.
 * The escalation chain has no such limit: each escalation alarm is stopped by
 * the OS after its own fixed duration.
 */
export const MIN_ESCALATE_AFTER_SECONDS = 10;
export const MAX_ESCALATE_AFTER_SECONDS = 60;
export const MAX_ESCALATION_STEPS = 5;
export const MIN_STEP_WAIT_SECONDS = 10;
export const MAX_STEP_WAIT_SECONDS = 1800;

/**
 * Roles that must always get the new-order alarm: both outlet roles. An order
 * that no outlet device is told about is the one failure this whole system
 * exists to prevent. The dashboard shows these locked on.
 */
export const NEW_ORDER_REQUIRED_ROLES: UserRole[] = [...BRANCH_BOUND_ROLES];

/**
 * Roles that can be given the right to accept an escalated order: every role
 * except the outlet ones. Super Admin is always on, so an escalated order can
 * never be left with nobody able to take it.
 */
export const ESCALATION_ACCEPT_ALLOWED_ROLES: UserRole[] = [
  UserRole.MANAGER,
  UserRole.BUSINESS_HEAD,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
];
export const ESCALATION_ACCEPT_REQUIRED_ROLES: UserRole[] = [UserRole.SUPER_ADMIN];

/**
 * A step's alarm goes out a moment after the order is marked escalated, and the
 * notification service and the backend keep their own clocks, so a role is
 * treated as alarmed this much BEFORE its step's time. Without it a role could be
 * refused in the instant its own alarm is ringing.
 */
export const ALARM_GRACE_MS = 3_000;

/**
 * Today's behaviour, used whenever nothing has been saved: outlet staff and the
 * Manager ring when the order arrives, it escalates after 50s, and Super Admin,
 * Admin and Business Head are alarmed together. The 50s is only the number
 * reported to the dashboard — while nothing is saved the notification service
 * keeps using its ESCALATION_THRESHOLD_SECONDS / RETRY_INTERVAL_SECONDS /
 * MAX_RETRIES settings for the actual timing, so .env.prod stays in charge until
 * someone saves.
 */
export const DEFAULT_ALERT_CONFIG: AlertConfig = {
  newOrder: {
    roles: [UserRole.BRANCH_MANAGER, UserRole.STAFF, UserRole.MANAGER],
    escalateAfterSeconds: 50,
  },
  escalation: [
    {
      roles: [UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.BUSINESS_HEAD],
      waitSeconds: 0,
    },
  ],
  // Manager and above — the roles that could already settle an escalated order.
  escalationAccept: {
    roles: [
      UserRole.MANAGER,
      UserRole.BUSINESS_HEAD,
      UserRole.ADMIN,
      UserRole.SUPER_ADMIN,
    ],
    onlyOnceAlarmed: false,
  },
};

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

function checkRoles(name: string, roles: UserRole[], errors: string[]): void {
  const valid = new Set<string>(Object.values(UserRole));
  if (roles.length === 0) errors.push(`${name} needs at least one role.`);
  if (new Set(roles).size !== roles.length) errors.push(`${name} lists a role more than once.`);
  for (const r of roles) {
    if (!valid.has(r)) errors.push(`${name} has an unknown role "${r}".`);
  }
}

/**
 * Check a configuration. Returns every problem found, so the dashboard can show
 * them all at once; an empty array means it is safe to save.
 */
export function validateAlertConfig(config: AlertConfig): string[] {
  const errors: string[] = [];
  const { newOrder, escalation } = config;

  // ── stage 1: new-order alarm ──
  checkRoles('The new-order alarm', newOrder.roles, errors);

  const missing = NEW_ORDER_REQUIRED_ROLES.filter((r) => !newOrder.roles.includes(r));
  if (missing.length > 0) {
    errors.push(
      `The new-order alarm must always include outlet staff (${missing.join(', ')} missing).`,
    );
  }

  const after = newOrder.escalateAfterSeconds;
  if (
    !Number.isInteger(after) ||
    after < MIN_ESCALATE_AFTER_SECONDS ||
    after > MAX_ESCALATE_AFTER_SECONDS
  ) {
    errors.push(
      `The order must ring for between ${MIN_ESCALATE_AFTER_SECONDS} and ${MAX_ESCALATE_AFTER_SECONDS} seconds before it escalates.`,
    );
  }

  // ── stage 2: escalation chain ──
  if (escalation.length < 1) {
    errors.push('Add at least one escalation step.');
  }
  if (escalation.length > MAX_ESCALATION_STEPS) {
    errors.push(`At most ${MAX_ESCALATION_STEPS} escalation steps are allowed.`);
  }

  escalation.forEach((step, i) => {
    const name = `Escalation step ${i + 1}`;
    checkRoles(name, step.roles, errors);

    const outlet = step.roles.filter((r) => BRANCH_BOUND_ROLES.includes(r));
    if (outlet.length > 0) {
      errors.push(`${name} cannot include outlet roles; the escalation alarm is not tied to one outlet.`);
    }

    if (i < escalation.length - 1) {
      const w = step.waitSeconds;
      if (!Number.isInteger(w) || w < MIN_STEP_WAIT_SECONDS || w > MAX_STEP_WAIT_SECONDS) {
        errors.push(
          `${name} must wait between ${MIN_STEP_WAIT_SECONDS} and ${MAX_STEP_WAIT_SECONDS} seconds before the next step.`,
        );
      }
    }
  });

  // ── accepting an escalated order ──
  const accept = config.escalationAccept;
  checkRoles('The roles that may accept an escalated order', accept.roles, errors);
  if (accept.roles.some((r) => BRANCH_BOUND_ROLES.includes(r))) {
    errors.push('Outlet roles can never accept an escalated order.');
  }
  const missingAccept = ESCALATION_ACCEPT_REQUIRED_ROLES.filter((r) => !accept.roles.includes(r));
  if (missingAccept.length > 0) {
    errors.push(
      `Super Admin must always be able to accept an escalated order (${missingAccept.join(', ')} missing).`,
    );
  }

  return errors;
}

/**
 * The roles the escalation chain has alarmed by `now`, given when the order
 * escalated. Step 1 is alarmed at the moment of escalation, step k at the
 * escalation plus every earlier step's wait. Worked out from the clock, not
 * tracked, so the backend needs nothing from the notification service.
 */
export function rolesAlarmedSoFar(
  escalation: EscalationStep[],
  escalatedAt: Date,
  now: Date,
): UserRole[] {
  const elapsedMs = now.getTime() - escalatedAt.getTime() + ALARM_GRACE_MS;
  const alarmed = new Set<UserRole>();
  let stepStartMs = 0;
  for (const step of escalation) {
    if (elapsedMs < stepStartMs) break;
    step.roles.forEach((r) => alarmed.add(r));
    stepStartMs += step.waitSeconds * 1000;
  }
  return [...alarmed];
}

export type AcceptDecision =
  | { allowed: true }
  | { allowed: false; reason: 'ROLE_NOT_ALLOWED' | 'NOT_YET_ALARMED' };

/** May a user with this role accept an escalated order right now? */
export function decideEscalatedAccept(
  role: UserRole,
  config: AlertConfig,
  escalatedAt: Date | null,
  now: Date,
): AcceptDecision {
  // Super Admin is never refused: nothing can strand an escalated order.
  if (role === UserRole.SUPER_ADMIN) return { allowed: true };
  if (!config.escalationAccept.roles.includes(role)) {
    return { allowed: false, reason: 'ROLE_NOT_ALLOWED' };
  }
  if (config.escalationAccept.onlyOnceAlarmed) {
    const alarmed = rolesAlarmedSoFar(config.escalation, escalatedAt ?? now, now);
    if (!alarmed.includes(role)) return { allowed: false, reason: 'NOT_YET_ALARMED' };
  }
  return { allowed: true };
}
