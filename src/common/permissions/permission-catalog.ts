import { UserRole } from '../enums/user-role.enum';

// What a job title may do on one page of the dashboard.
//   OFF  - the page is hidden and its data cannot be read.
//   VIEW - the page can be opened, but nothing on it can be changed.
//   EDIT - the page can be opened and changed.
export enum PermissionLevel {
  OFF = 'OFF',
  VIEW = 'VIEW',
  EDIT = 'EDIT',
}

export const LEVEL_RANK: Record<PermissionLevel, number> = {
  [PermissionLevel.OFF]: 0,
  [PermissionLevel.VIEW]: 1,
  [PermissionLevel.EDIT]: 2,
};

// Job titles the Super Admin can set. Super Admin itself always has EDIT on
// everything and cannot be changed, so nobody can lock the owner out.
export const EDITABLE_ROLES = [
  UserRole.ADMIN,
  UserRole.BUSINESS_HEAD,
  UserRole.MANAGER,
  UserRole.BRANCH_MANAGER,
  UserRole.STAFF,
] as const;

export type EditableRole = (typeof EDITABLE_ROLES)[number];

// Job titles tied to one branch. Pages whose data covers every branch
// (users, logs, customers ...) are capped for them by `branchRoleMax`, since
// those pages have no per-branch filter.
export const BRANCH_BOUND_ROLES: UserRole[] = [
  UserRole.BRANCH_MANAGER,
  UserRole.STAFF,
];

export interface PermissionArea {
  key: string;
  label: string;
  description: string;
  levels: PermissionLevel[];
  // Highest level a branch-bound job title may be given.
  branchRoleMax: PermissionLevel;
  // Today's access, so turning this feature on changes nothing.
  defaults: Record<EditableRole, PermissionLevel>;
}

const { OFF, VIEW, EDIT } = PermissionLevel;
const ALL3 = [OFF, VIEW, EDIT];

const d = (
  admin: PermissionLevel,
  businessHead: PermissionLevel,
  manager: PermissionLevel,
  branchManager: PermissionLevel,
  staff: PermissionLevel,
): Record<EditableRole, PermissionLevel> => ({
  [UserRole.ADMIN]: admin,
  [UserRole.BUSINESS_HEAD]: businessHead,
  [UserRole.MANAGER]: manager,
  [UserRole.BRANCH_MANAGER]: branchManager,
  [UserRole.STAFF]: staff,
});

// The order here is the order of rows on the Permissions page.
export const PERMISSION_AREAS: PermissionArea[] = [
  {
    key: 'orders',
    label: 'Orders',
    description:
      'Live orders and Order History. Edit = accept, complete, change payment, ask to delete, add add-ons. Archive and undo-complete still need a senior job title.',
    levels: [VIEW, EDIT],
    branchRoleMax: EDIT,
    defaults: d(EDIT, EDIT, EDIT, EDIT, EDIT),
  },
  {
    key: 'manual_order',
    label: 'Manual Order Entry',
    description: 'Create and edit orders by hand.',
    levels: [OFF, EDIT],
    branchRoleMax: EDIT,
    defaults: d(EDIT, EDIT, EDIT, EDIT, OFF),
  },
  {
    key: 'analytics',
    label: 'Analytics & Sales Report',
    description:
      'Sales charts and report downloads. Branch Manager and Staff only see their own branch.',
    levels: [OFF, VIEW],
    branchRoleMax: VIEW,
    defaults: d(VIEW, VIEW, VIEW, VIEW, OFF),
  },
  {
    key: 'profit',
    label: 'Profit',
    description:
      'Approximate profit of completed orders: what customers paid, minus the platform’s commission, minus the ingredients used, with Foodpanda, Pathao and Foodi apart from the normal menu. Edit also lets them set each platform’s commission %. Branch Manager only sees their own branch.',
    levels: ALL3,
    branchRoleMax: VIEW,
    defaults: d(VIEW, VIEW, OFF, OFF, OFF),
  },
  {
    key: 'menu',
    label: 'Menu Management',
    description:
      'Website menu: categories, items, prices, images, Excel import.',
    levels: ALL3,
    branchRoleMax: VIEW,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'platform_menus',
    label: 'Platform Menus',
    description: 'Menus and prices for Foodpanda, Pathao, Foodi.',
    levels: ALL3,
    branchRoleMax: VIEW,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'addons',
    label: 'Add-ons',
    description: 'The list of add-ons that can be put on orders.',
    levels: ALL3,
    branchRoleMax: VIEW,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'inventory',
    label: 'Inventory',
    description:
      'Central inventory: the item list (default quantity and price) and purchases that add stock.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'inventory_transfers',
    label: 'Inventory → Transfers & Outlet stock',
    description:
      'Sending stock from central to outlets, and the Outlet stock tab. Also needs access to the Inventory page.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'inventory_refills',
    label: 'Inventory → Refill requests',
    description:
      'Central handling of outlet refill requests (send or reject). Also needs access to the Inventory page.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'inventory_reorder',
    label: 'Inventory → Reorder (ROL/ROQ)',
    description:
      'Seeing the reorder report (what is low and what to order). Changing an item’s level or quantity is part of Inventory. Also needs access to the Inventory page.',
    levels: [OFF, VIEW],
    branchRoleMax: OFF,
    defaults: d(VIEW, OFF, OFF, OFF, OFF),
  },
  {
    key: 'kitchen',
    label: 'Central Kitchen',
    description:
      'Central Kitchen (D): opening the page, the stock and history, and raw materials received from central. The rows below control the rest.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'kitchen_recipes',
    label: 'Kitchen → Final products & recipes',
    description:
      'Create and edit final products and their recipes. Also needs access to the Central Kitchen page.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'kitchen_production',
    label: 'Kitchen → Making batches',
    description:
      'Record and undo production batches. Also needs access to the Central Kitchen page.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'kitchen_send',
    label: 'Kitchen → Sending to outlets',
    description:
      'Send final products to outlets and undo sends. Also needs access to the Central Kitchen page.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'branch_stock',
    label: 'Branch Stock',
    description:
      'Each branch’s own stock: buy locally, record usage, stock counts. Branch Manager and Staff only see their own branch.',
    levels: ALL3,
    branchRoleMax: EDIT,
    defaults: d(EDIT, VIEW, VIEW, EDIT, OFF),
  },
  {
    key: 'stock_report',
    label: 'Stock Report',
    description:
      'Opening, bought, sent, sold and closing stock with its worth. Branch Manager only sees their own branch.',
    levels: [OFF, VIEW],
    branchRoleMax: VIEW,
    defaults: d(VIEW, VIEW, VIEW, VIEW, OFF),
  },
  {
    key: 'core_items',
    label: 'Core Items',
    description: 'The list of core food items.',
    levels: ALL3,
    branchRoleMax: VIEW,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'branches',
    label: 'Branch Management',
    description: 'Add, edit and remove branches.',
    levels: ALL3,
    branchRoleMax: VIEW,
    defaults: d(EDIT, VIEW, VIEW, OFF, OFF),
  },
  {
    key: 'users',
    label: 'User Management',
    description:
      'Create, edit, block users and reset passwords. A user can still only manage lower job titles.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'customers',
    label: 'Customers',
    description: 'Customer list and their orders.',
    levels: [OFF, VIEW],
    branchRoleMax: OFF,
    defaults: d(VIEW, OFF, OFF, OFF, OFF),
  },
  {
    key: 'delete_requests',
    label: 'Delete Requests',
    description: 'Approve or reject requests to delete orders.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'payment_requests',
    label: 'Payment Requests',
    description: 'Approve or reject requests to change an order’s payment.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'sales_import',
    label: 'Sales Import',
    description: 'Import old ChillyPOS sales, and undo imports.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, OFF, OFF, OFF, OFF),
  },
  {
    key: 'settings',
    label: 'Settings',
    description: 'Manual entry prices: VAT, delivery charge, platform fee.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(EDIT, EDIT, OFF, OFF, OFF),
  },
  {
    key: 'logs',
    label: 'Logs',
    description: 'Who did what, and when.',
    levels: [OFF, VIEW],
    branchRoleMax: OFF,
    defaults: d(VIEW, OFF, OFF, OFF, OFF),
  },
  {
    key: 'cms',
    label: 'Website CMS',
    description: 'Slides and videos on the public website.',
    levels: [OFF, EDIT],
    branchRoleMax: OFF,
    defaults: d(OFF, OFF, OFF, OFF, OFF),
  },
  {
    key: 'alarms',
    label: 'Alarms',
    description:
      'Who rings for a new order, the escalation chain and who may accept an escalated order. Off for everyone except Super Admin unless you turn it on.',
    levels: ALL3,
    branchRoleMax: OFF,
    defaults: d(OFF, OFF, OFF, OFF, OFF),
  },
  {
    key: 'information',
    label: 'Information',
    description:
      'The guide to the reports and to who can do what. Off for everyone except Super Admin unless you turn it on.',
    levels: [OFF, VIEW],
    branchRoleMax: OFF,
    defaults: d(OFF, OFF, OFF, OFF, OFF),
  },
];

export type PermissionAreaKey = string;

export const AREA_BY_KEY = new Map(PERMISSION_AREAS.map((a) => [a.key, a]));

export function isEditableRole(role: string): role is EditableRole {
  return (EDITABLE_ROLES as readonly string[]).includes(role);
}

// The levels the Super Admin may pick for this job title on this page.
export function allowedLevels(
  area: PermissionArea,
  role: EditableRole,
): PermissionLevel[] {
  if (!BRANCH_BOUND_ROLES.includes(role)) return area.levels;
  const max = LEVEL_RANK[area.branchRoleMax];
  const allowed = area.levels.filter((l) => LEVEL_RANK[l] <= max);
  // Orders has no OFF, so a capped list is never empty there; for others
  // OFF is always present.
  return allowed.length ? allowed : [area.levels[0]];
}
