import { UserRole } from '../../common/enums/user-role.enum';
import {
  AlertLevelConfig,
  DEFAULT_ALERT_LEVELS,
  MAX_TOTAL_WINDOW_SECONDS,
  parseRoles,
  splitRolesByScope,
  totalWindowSeconds,
  validateAlertLevels,
} from './alert-levels';

const { SUPER_ADMIN, ADMIN, BUSINESS_HEAD, MANAGER, BRANCH_MANAGER, STAFF } = UserRole;

const lvl = (
  level: number,
  roles: UserRole[],
  waitSeconds: number,
  keepPreviousRinging = true,
): AlertLevelConfig => ({ level, roles, waitSeconds, keepPreviousRinging });

describe('DEFAULT_ALERT_LEVELS', () => {
  it('is itself a valid ladder', () => {
    expect(validateAlertLevels(DEFAULT_ALERT_LEVELS)).toEqual([]);
  });

  it('reproduces the pre-ladder 50s window (30s threshold + 20s retry x 1)', () => {
    expect(totalWindowSeconds(DEFAULT_ALERT_LEVELS)).toBe(50);
  });

  it('ends with the oversight roles that got the escalation alert before', () => {
    const last = DEFAULT_ALERT_LEVELS[DEFAULT_ALERT_LEVELS.length - 1];
    expect(last.roles).toEqual([SUPER_ADMIN, ADMIN, BUSINESS_HEAD]);
  });
});

describe('validateAlertLevels', () => {
  const good = [
    lvl(1, [BRANCH_MANAGER, STAFF], 30),
    lvl(2, [MANAGER], 20),
    lvl(3, [SUPER_ADMIN, ADMIN], 0),
  ];

  it('accepts a normal three-level ladder', () => {
    expect(validateAlertLevels(good)).toEqual([]);
  });

  it('accepts the smallest ladder: alert level plus final', () => {
    expect(
      validateAlertLevels([lvl(1, [BRANCH_MANAGER, STAFF], 40), lvl(2, [ADMIN], 0)]),
    ).toEqual([]);
  });

  it('rejects a single level', () => {
    expect(validateAlertLevels([lvl(1, [BRANCH_MANAGER, STAFF], 0)]).join(' ')).toMatch(
      /at least two levels/,
    );
  });

  it('rejects more than five levels', () => {
    const six = Array.from({ length: 6 }, (_, i) =>
      lvl(i + 1, i === 0 ? [BRANCH_MANAGER, STAFF] : [MANAGER], 5),
    );
    expect(validateAlertLevels(six).join(' ')).toMatch(/At most 5 levels/);
  });

  it('rejects a level with no roles', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF], 30), lvl(2, [], 20), lvl(3, [ADMIN], 0)];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/Level 2 needs at least one role/);
  });

  it('rejects an empty final level', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF], 30), lvl(2, [], 0)];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/final level needs at least one role/);
  });

  it('rejects a repeated role within a level', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF, STAFF], 30), lvl(2, [ADMIN], 0)];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/more than once/);
  });

  it('rejects an unknown role', () => {
    const ladder = [
      lvl(1, [BRANCH_MANAGER, STAFF], 30),
      lvl(2, ['JANITOR' as UserRole], 0),
    ];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/unknown role "JANITOR"/);
  });

  it('requires both outlet roles on level 1 and names the missing one', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, MANAGER], 30), lvl(2, [ADMIN], 0)];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/outlet staff \(STAFF missing\)/);
  });

  it('does not let outlet roles reach the final level', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF], 30), lvl(2, [ADMIN, STAFF], 0)];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/final level cannot include outlet roles/);
  });

  it('rejects a wait under the minimum', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF], 3), lvl(2, [ADMIN], 0)];
    expect(validateAlertLevels(ladder).join(' ')).toMatch(/Level 1 must wait at least 5 seconds/);
  });

  it('rejects a non-integer wait', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF], 7.5), lvl(2, [ADMIN], 0)];
    expect(validateAlertLevels(ladder).length).toBeGreaterThan(0);
  });

  it('does not check the final level wait (it is forced to 0 on save)', () => {
    const ladder = [lvl(1, [BRANCH_MANAGER, STAFF], 30), lvl(2, [ADMIN], 999)];
    expect(validateAlertLevels(ladder)).toEqual([]);
    expect(totalWindowSeconds(ladder)).toBe(30);
  });

  it('allows exactly the maximum window and rejects one second more', () => {
    const at = [
      lvl(1, [BRANCH_MANAGER, STAFF], MAX_TOTAL_WINDOW_SECONDS - 20),
      lvl(2, [MANAGER], 20),
      lvl(3, [ADMIN], 0),
    ];
    expect(validateAlertLevels(at)).toEqual([]);

    const over = [
      lvl(1, [BRANCH_MANAGER, STAFF], MAX_TOTAL_WINDOW_SECONDS - 20 + 1),
      lvl(2, [MANAGER], 20),
      lvl(3, [ADMIN], 0),
    ];
    expect(validateAlertLevels(over).join(' ')).toMatch(/add up to 61 seconds/);
  });

  it('reports every problem at once, not just the first', () => {
    const ladder = [lvl(1, [MANAGER], 1), lvl(2, [], 0)];
    expect(validateAlertLevels(ladder).length).toBeGreaterThanOrEqual(3);
  });
});

describe('totalWindowSeconds', () => {
  it('sums every wait except the final level', () => {
    expect(
      totalWindowSeconds([lvl(1, [STAFF], 10), lvl(2, [MANAGER], 15), lvl(3, [ADMIN], 99)]),
    ).toBe(25);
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

  it.each([null, undefined, '', 'not json', '{"a":1}', '"STAFF"'])(
    'returns [] for %p',
    (raw) => {
      expect(parseRoles(raw as string | null | undefined)).toEqual([]);
    },
  );

  it('drops unknown and non-string entries instead of throwing', () => {
    expect(parseRoles('["STAFF","JANITOR",7,null]')).toEqual([STAFF]);
  });
});
