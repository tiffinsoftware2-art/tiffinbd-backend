import { UserRole } from '../../common/enums/user-role.enum';
import {
  AlertConfig,
  DEFAULT_ALERT_CONFIG,
  EscalationStep,
  MAX_ESCALATE_AFTER_SECONDS,
  MAX_STEP_WAIT_SECONDS,
  parseRoles,
  splitRolesByScope,
  validateAlertConfig,
} from './alert-config';

const { SUPER_ADMIN, ADMIN, BUSINESS_HEAD, MANAGER, BRANCH_MANAGER, STAFF } = UserRole;

const OUTLET = [BRANCH_MANAGER, STAFF];
const step = (roles: UserRole[], waitSeconds = 0): EscalationStep => ({ roles, waitSeconds });
const cfg = (
  newRoles: UserRole[],
  escalateAfterSeconds: number,
  escalation: EscalationStep[],
): AlertConfig => ({ newOrder: { roles: newRoles, escalateAfterSeconds }, escalation });
const msgs = (c: AlertConfig) => validateAlertConfig(c).join(' | ');

describe('DEFAULT_ALERT_CONFIG', () => {
  it('is itself valid', () => {
    expect(validateAlertConfig(DEFAULT_ALERT_CONFIG)).toEqual([]);
  });

  it('rings outlet staff and the Manager, then escalates to the oversight roles together', () => {
    expect(DEFAULT_ALERT_CONFIG.newOrder.roles).toEqual([BRANCH_MANAGER, STAFF, MANAGER]);
    expect(DEFAULT_ALERT_CONFIG.escalation).toHaveLength(1);
    expect(DEFAULT_ALERT_CONFIG.escalation[0].roles).toEqual([SUPER_ADMIN, ADMIN, BUSINESS_HEAD]);
  });
});

describe('validateAlertConfig — new-order alarm', () => {
  const chain = [step([MANAGER])];

  it('accepts outlet staff alone', () => {
    expect(validateAlertConfig(cfg(OUTLET, 30, chain))).toEqual([]);
  });

  it('accepts adding any role to the new-order alarm', () => {
    expect(
      validateAlertConfig(cfg([...OUTLET, MANAGER, ADMIN, SUPER_ADMIN, BUSINESS_HEAD], 30, chain)),
    ).toEqual([]);
  });

  it('requires both outlet roles and names the missing one', () => {
    expect(msgs(cfg([BRANCH_MANAGER, MANAGER], 30, chain))).toMatch(/outlet staff \(STAFF missing\)/);
    expect(msgs(cfg([STAFF], 30, chain))).toMatch(/outlet staff \(BRANCH_MANAGER missing\)/);
  });

  it('rejects an empty role list', () => {
    expect(msgs(cfg([], 30, chain))).toMatch(/new-order alarm needs at least one role/);
  });

  it('rejects a repeated role and an unknown role', () => {
    expect(msgs(cfg([...OUTLET, STAFF], 30, chain))).toMatch(/more than once/);
    expect(msgs(cfg([...OUTLET, 'JANITOR' as UserRole], 30, chain))).toMatch(/unknown role "JANITOR"/);
  });

  it('allows exactly 10..60 seconds and rejects either side', () => {
    expect(validateAlertConfig(cfg(OUTLET, 10, chain))).toEqual([]);
    expect(validateAlertConfig(cfg(OUTLET, MAX_ESCALATE_AFTER_SECONDS, chain))).toEqual([]);
    expect(msgs(cfg(OUTLET, 9, chain))).toMatch(/between 10 and 60 seconds/);
    expect(msgs(cfg(OUTLET, 61, chain))).toMatch(/between 10 and 60 seconds/);
  });

  it('rejects a non-integer duration', () => {
    expect(validateAlertConfig(cfg(OUTLET, 30.5, chain)).length).toBeGreaterThan(0);
  });
});

describe('validateAlertConfig — escalation chain', () => {
  it('accepts a single step (everyone together, like today)', () => {
    expect(validateAlertConfig(cfg(OUTLET, 30, [step([MANAGER, ADMIN, SUPER_ADMIN])]))).toEqual([]);
  });

  it('accepts the Manager -> Admin -> Super Admin chain', () => {
    expect(
      validateAlertConfig(
        cfg(OUTLET, 30, [step([MANAGER], 60), step([ADMIN], 120), step([SUPER_ADMIN])]),
      ),
    ).toEqual([]);
  });

  it('rejects an empty chain', () => {
    expect(msgs(cfg(OUTLET, 30, []))).toMatch(/at least one escalation step/);
  });

  it('allows five steps and rejects six', () => {
    const five = [step([MANAGER], 10), step([MANAGER], 10), step([ADMIN], 10), step([ADMIN], 10), step([SUPER_ADMIN])];
    expect(validateAlertConfig(cfg(OUTLET, 30, five))).toEqual([]);
    expect(msgs(cfg(OUTLET, 30, [step([MANAGER], 10), ...five]))).toMatch(/At most 5 escalation steps/);
  });

  it('rejects a step with no roles, naming the step', () => {
    expect(msgs(cfg(OUTLET, 30, [step([MANAGER], 30), step([])]))).toMatch(/Escalation step 2 needs at least one role/);
  });

  it('rejects outlet roles in any step', () => {
    expect(msgs(cfg(OUTLET, 30, [step([MANAGER, STAFF])]))).toMatch(/Escalation step 1 cannot include outlet roles/);
  });

  it('rejects a repeated or unknown role in a step', () => {
    expect(msgs(cfg(OUTLET, 30, [step([MANAGER, MANAGER])]))).toMatch(/more than once/);
    expect(msgs(cfg(OUTLET, 30, [step(['X' as UserRole])]))).toMatch(/unknown role "X"/);
  });

  it('checks the wait on every step except the last', () => {
    expect(msgs(cfg(OUTLET, 30, [step([MANAGER], 5), step([ADMIN])]))).toMatch(/step 1 must wait between 10 and 1800/);
    expect(msgs(cfg(OUTLET, 30, [step([MANAGER], MAX_STEP_WAIT_SECONDS + 1), step([ADMIN])]))).toMatch(/step 1 must wait/);
    expect(validateAlertConfig(cfg(OUTLET, 30, [step([MANAGER], 10), step([ADMIN])]))).toEqual([]);
    expect(validateAlertConfig(cfg(OUTLET, 30, [step([MANAGER], MAX_STEP_WAIT_SECONDS), step([ADMIN])]))).toEqual([]);
  });

  it('does not check the last step’s wait (it is forced to 0 on save)', () => {
    expect(validateAlertConfig(cfg(OUTLET, 30, [step([MANAGER], 30), step([ADMIN], 99999)]))).toEqual([]);
  });

  it('puts no 60s cap on the chain itself', () => {
    expect(
      validateAlertConfig(cfg(OUTLET, 30, [step([MANAGER], 600), step([ADMIN], 600), step([SUPER_ADMIN])])),
    ).toEqual([]);
  });

  it('reports every problem at once, not just the first', () => {
    expect(
      validateAlertConfig(cfg([MANAGER], 3, [step([], 1), step([STAFF])])).length,
    ).toBeGreaterThanOrEqual(5);
  });
});

describe('splitRolesByScope', () => {
  it('puts outlet roles in branchBound and everything else in global', () => {
    expect(splitRolesByScope([STAFF, MANAGER, BRANCH_MANAGER, ADMIN])).toEqual({
      branchBound: [STAFF, BRANCH_MANAGER],
      global: [MANAGER, ADMIN],
    });
  });

  it('handles an empty list', () => {
    expect(splitRolesByScope([])).toEqual({ branchBound: [], global: [] });
  });
});

describe('parseRoles', () => {
  it('parses a stored JSON array', () => {
    expect(parseRoles('["STAFF","MANAGER"]')).toEqual([STAFF, MANAGER]);
  });

  it.each([null, undefined, '', 'not json', '{"a":1}', '"STAFF"'])('returns [] for %p', (raw) => {
    expect(parseRoles(raw as string | null | undefined)).toEqual([]);
  });

  it('drops unknown and non-string entries instead of throwing', () => {
    expect(parseRoles('["STAFF","JANITOR",7,null]')).toEqual([STAFF]);
  });
});
