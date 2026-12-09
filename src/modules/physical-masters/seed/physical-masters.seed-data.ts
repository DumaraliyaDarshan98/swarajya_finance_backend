/** Default masters for empty databases. Keys are type names; values are sub-category names. */
export const PHYSICAL_VERIFICATION_TYPE_SEED: string[] = [
  'PD (Personal discussion)',
  'FI (First Instant)',
  'RCU (Risk Containment Unit)',
  'Investigation',
  'Mystery Call',
  'Mystery Shopping',
  'Complaint',
];

export const PHYSICAL_SUB_CATEGORY_SEED: Record<string, string[]> = {
  'PD (Personal discussion)': ['Residence PD', 'Office PD', 'Both PD'],
  'FI (First Instant)': ['Salaried', 'Business', 'Professional'],
  'RCU (Risk Containment Unit)': ['Document RCU', 'Field RCU', 'Trigger RCU'],
  Investigation: [
    'Fraud Investigation',
    'Background Check',
    'Asset Verification',
  ],
  'Mystery Call': ['Branch Call', 'Customer Care', 'Field Agent Call'],
  'Mystery Shopping': ['Branch Visit', 'Service Quality', 'Staff Behaviour'],
  Complaint: ['Service Complaint', 'Staff Complaint', 'Process Complaint'],
};

export const PHYSICAL_PRODUCT_SEED: string[] = [
  'Home Loan',
  'Personal Loan',
  'Business Loan',
  'Auto Loan',
  'Two Wheeler Loan',
  'Credit Card',
  'LAP',
  'Education Loan',
  'Gold Loan',
  'Working Capital',
];
