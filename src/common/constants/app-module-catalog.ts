/**
 * Single source of truth for Role Management ↔ Sidebar module sync.
 * Keep in sync with frontend menu.service.ts moduleCode values.
 *
 * - isGroup: UI parent only (not granted via role_permissions / guards)
 * - parentCode: Role UI tree parent (group or null for roots)
 */
export type AppModuleCatalogEntry = {
  name: string;
  code: string;
  description: string;
  sortOrder: number;
  parentCode?: string | null;
  isGroup?: boolean;
};

export const APP_MODULE_CATALOG: AppModuleCatalogEntry[] = [
  {
    name: 'Dashboard',
    code: 'DASHBOARD',
    description: 'Home dashboard',
    sortOrder: 10,
  },

  {
    name: 'Masters',
    code: 'GROUP_MASTERS',
    description: 'Master data configuration',
    sortOrder: 20,
    isGroup: true,
  },
  {
    name: 'Physical Verification Types',
    code: 'PHYSICAL_VERIFICATION_TYPE',
    description: 'Physical case verification type master',
    sortOrder: 21,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'Physical Sub Categories',
    code: 'PHYSICAL_VERIFICATION_SUB_CATEGORY',
    description: 'Physical case sub category master',
    sortOrder: 22,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'Physical Products',
    code: 'PHYSICAL_PRODUCT',
    description: 'Physical case product master',
    sortOrder: 23,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'Training',
    code: 'TRAINING',
    description: 'Training lessons and certificates',
    sortOrder: 24,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'Portal List',
    code: 'PORTAL_LIST',
    description: 'Portal catalog master',
    sortOrder: 25,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'AI Tools',
    code: 'AI_TOOLS',
    description: 'AI tools master',
    sortOrder: 26,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'RCU Triggers',
    code: 'RCU_TRIGGERS',
    description: 'RCU trigger catalog',
    sortOrder: 27,
    parentCode: 'GROUP_MASTERS',
  },
  {
    name: 'Forensic Checks',
    code: 'FORENSIC_CHECKS',
    description: 'Forensic checks catalog',
    sortOrder: 28,
    parentCode: 'GROUP_MASTERS',
  },

  {
    name: 'Finance',
    code: 'GROUP_FINANCE',
    description: 'Revenue, expenses, and salary finance',
    sortOrder: 30,
    isGroup: true,
  },
  {
    name: 'Billing & Finance',
    code: 'BILLING',
    description: 'Tax, billing rates, revenue, expenses, salary payments',
    sortOrder: 31,
    parentCode: 'GROUP_FINANCE',
  },

  {
    name: 'User Management',
    code: 'GROUP_USER_MGMT',
    description: 'Platform users, attendance, leave, clients, and roles',
    sortOrder: 40,
    isGroup: true,
  },
  {
    name: 'Internal Users',
    code: 'INTERNAL_USER_MANAGEMENT',
    description: 'Internal employees and reporting hierarchy',
    sortOrder: 41,
    parentCode: 'GROUP_USER_MGMT',
  },
  {
    name: 'Attendance',
    code: 'ATTENDANCE',
    description: 'Internal user attendance administration',
    sortOrder: 42,
    parentCode: 'GROUP_USER_MGMT',
  },
  {
    name: 'Leave Management',
    code: 'LEAVE_MANAGEMENT',
    description: 'Leave request approvals and leave administration',
    sortOrder: 43,
    parentCode: 'GROUP_USER_MGMT',
  },
  {
    name: 'Client Management',
    code: 'CLIENT_MANAGEMENT',
    description: 'Manage client organizations',
    sortOrder: 44,
    parentCode: 'GROUP_USER_MGMT',
  },
  {
    name: 'Role Management',
    code: 'ROLE_MANAGEMENT',
    description: 'Manage roles and module permissions',
    sortOrder: 45,
    parentCode: 'GROUP_USER_MGMT',
  },

  {
    name: 'Audit Logs / Reports',
    code: 'AUDIT_LOG',
    description: 'Security and activity audit trails / reports',
    sortOrder: 50,
  },

  {
    name: 'Hiring',
    code: 'GROUP_HIRING',
    description: 'Hiring positions, departments, designations',
    sortOrder: 60,
    isGroup: true,
  },
  {
    name: 'Hiring Positions',
    code: 'HIRING_POSITIONS',
    description: 'Open hiring positions',
    sortOrder: 61,
    parentCode: 'GROUP_HIRING',
  },
  {
    name: 'Departments',
    code: 'DEPARTMENTS',
    description: 'Hiring department master',
    sortOrder: 62,
    parentCode: 'GROUP_HIRING',
  },
  {
    name: 'Designations',
    code: 'DESIGNATIONS',
    description: 'Hiring designation master',
    sortOrder: 63,
    parentCode: 'GROUP_HIRING',
  },

  {
    name: 'Verification',
    code: 'GROUP_VERIFICATION',
    description: 'Digital, OCR, and physical verification cases',
    sortOrder: 70,
    isGroup: true,
  },
  {
    name: 'Verification Cases',
    code: 'VERIFICATION',
    description: 'Physical / digital / OCR verification workflows',
    sortOrder: 71,
    parentCode: 'GROUP_VERIFICATION',
  },
  {
    name: 'PV · Field Agent Assignment',
    code: 'PV_ASSIGNMENT',
    description: 'Assign / re-assign field agents to physical verification address cases',
    sortOrder: 72,
    parentCode: 'GROUP_VERIFICATION',
  },
  {
    name: 'PV · Document Review',
    code: 'PV_DOCUMENT_REVIEW',
    description: 'Approve or reject physical verification documents (remark required)',
    sortOrder: 73,
    parentCode: 'GROUP_VERIFICATION',
  },
  {
    name: 'PV · Case Review',
    code: 'PV_CASE_REVIEW',
    description: 'Approve or reject field agent address visit submissions',
    sortOrder: 74,
    parentCode: 'GROUP_VERIFICATION',
  },
  {
    name: 'PV · Final Status & Report',
    code: 'PV_FINAL_REPORT',
    description: 'Set POSITIVE / NEGATIVE / REFER and generate the final client report',
    sortOrder: 75,
    parentCode: 'GROUP_VERIFICATION',
  },

  {
    name: 'Field Agent',
    code: 'GROUP_FIELD_AGENT',
    description: 'Field agents, attendance, wallet, withdrawals',
    sortOrder: 80,
    isGroup: true,
  },
  {
    name: 'Field Agents',
    code: 'FIELD_AGENT',
    description: 'Agent listing, attendance, wallet, payouts',
    sortOrder: 81,
    parentCode: 'GROUP_FIELD_AGENT',
  },

  {
    name: 'Customer Calling',
    code: 'GROUP_CUSTOMER_CALLING',
    description: 'Automated customer calls, questionnaires, recordings and telephony provider',
    sortOrder: 82,
    isGroup: true,
  },
  {
    name: 'Calling Dashboard & Reports',
    code: 'CALL_DASHBOARD',
    description: 'View calling dashboard / reports (VIEW); export call reports (EDIT)',
    sortOrder: 83,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },
  {
    name: 'Calling Configurations',
    code: 'CALLING_CONFIGURATION',
    description: 'Status-triggered calling rules by verification type / sub-type',
    sortOrder: 84,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },
  {
    name: 'Call Questionnaires',
    code: 'CALLING_QUESTIONNAIRE',
    description: 'Build and manage DTMF questionnaires (drafts)',
    sortOrder: 85,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },
  {
    name: 'Publish Questionnaires',
    code: 'CALLING_QUESTIONNAIRE_PUBLISH',
    description: 'Publish / archive questionnaire versions (EDIT)',
    sortOrder: 86,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },
  {
    name: 'Customer Call Operations',
    code: 'CUSTOMER_CALL_OPERATIONS',
    description: 'Manual call / recall customer (ADD); retry a call (EDIT)',
    sortOrder: 87,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },
  {
    name: 'Call History & Recordings',
    code: 'CALL_HISTORY',
    description: 'Call history, IVR responses, playback (VIEW); download recordings (EDIT)',
    sortOrder: 88,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },
  {
    name: 'Telephony Provider',
    code: 'TELEPHONY_PROVIDER',
    description: 'Provider status (VIEW); connectivity tests and suppression list (EDIT)',
    sortOrder: 89,
    parentCode: 'GROUP_CUSTOMER_CALLING',
  },

  {
    name: 'Settings',
    code: 'SETTINGS',
    description: 'Application settings, holidays, offer letter config',
    sortOrder: 90,
  },

  {
    name: 'Client Users',
    code: 'USER_MANAGEMENT',
    description: 'Manage client / organization users',
    sortOrder: 100,
  },
];

/** Platform-only codes hidden from client-tenant role UIs. */
export const PLATFORM_ONLY_MODULE_CODES = new Set([
  'GROUP_MASTERS',
  'GROUP_FINANCE',
  'GROUP_USER_MGMT',
  'GROUP_HIRING',
  'GROUP_VERIFICATION',
  'GROUP_FIELD_AGENT',
  'CLIENT_MANAGEMENT',
  'INTERNAL_USER_MANAGEMENT',
  'ATTENDANCE',
  'LEAVE_MANAGEMENT',
  'FIELD_AGENT',
  'PORTAL_LIST',
  'AI_TOOLS',
  'RCU_TRIGGERS',
  'FORENSIC_CHECKS',
  'DEPARTMENTS',
  'DESIGNATIONS',
  'HIRING_POSITIONS',
  'PHYSICAL_VERIFICATION_TYPE',
  'PHYSICAL_VERIFICATION_SUB_CATEGORY',
  'PHYSICAL_PRODUCT',
  'PV_ASSIGNMENT',
  'PV_DOCUMENT_REVIEW',
  'PV_CASE_REVIEW',
  'PV_FINAL_REPORT',
  'GROUP_CUSTOMER_CALLING',
  'CALL_DASHBOARD',
  'CALLING_CONFIGURATION',
  'CALLING_QUESTIONNAIRE',
  'CALLING_QUESTIONNAIRE_PUBLISH',
  'CUSTOMER_CALL_OPERATIONS',
  'CALL_HISTORY',
  'TELEPHONY_PROVIDER',
]);

/** PV workflow modules; roles that had VERIFICATION EDIT get them once when first created. */
export const PV_WORKFLOW_MODULE_CODES = [
  'PV_ASSIGNMENT',
  'PV_DOCUMENT_REVIEW',
  'PV_CASE_REVIEW',
  'PV_FINAL_REPORT',
] as const;

/** Assignable (non-group) codes for Super Admin full access. */
export const ASSIGNABLE_MODULE_CODES = APP_MODULE_CATALOG.filter(
  (m) => !m.isGroup,
).map((m) => m.code);
