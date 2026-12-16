/** Default 8-step Offer Letter templates for a new role pack. Fully editable by Super Admin. */
export interface DefaultOfferStepSeed {
  stepKey: string;
  title: string;
  icon: string;
  sortOrder: number;
  contentTemplate: string;
  metaJson?: Record<string, unknown> | null;
}

export const DEFAULT_OFFER_LETTER_STEPS: DefaultOfferStepSeed[] = [
  {
    stepKey: 'terms',
    title: 'Terms & Conditions',
    icon: 'bi-file-earmark-text',
    sortOrder: 1,
    contentTemplate: [
      'You agree to perform assigned duties professionally and within agreed timelines.',
      'All company data, client information, and reports are confidential and must not be shared outside authorised channels.',
      'You will comply with company policies, local laws, and role-specific guidelines.',
      'Misrepresentation, falsified documents, or misconduct may lead to disciplinary action including termination.',
      'Compensation and benefits are governed by company policy and may be revised with notice.',
      'The company may audit work outputs and access logs at any time.',
      'Continued use of the portal after acceptance constitutes agreement to these terms.',
    ].join('\n\n'),
  },
  {
    stepKey: 'offer-letter',
    title: 'Offer Letter',
    icon: 'bi-envelope-paper',
    sortOrder: 2,
    contentTemplate: [
      'Dear {{fullName}},',
      '',
      'We are pleased to offer you the position of {{customRoleName}} at Swarajya Finance.',
      'Employment type: {{employeeType}}.',
      'Email: {{email}} | Mobile: {{mobileNumber}}.',
      '',
      'This offer is subject to document verification and acceptance of company policies through the employee portal.',
      'Reference: {{referenceNo}} | Issue date: {{issueDate}}.',
      '',
      'We look forward to your contribution.',
    ].join('\n'),
    metaJson: { showOfferHeader: true },
  },
  {
    stepKey: 'join-confirm',
    title: 'Join Confirmation',
    icon: 'bi-calendar-check',
    sortOrder: 3,
    contentTemplate: [
      'Please confirm that your employment details below are correct.',
      'Role: {{customRoleName}}',
      'Employee type: {{employeeType}}',
      'Effective from (salary): {{effectiveFrom}}',
      'Contact HR if any correction is required before accepting.',
    ].join('\n\n'),
  },
  {
    stepKey: 'job-profile',
    title: 'Job Profile',
    icon: 'bi-briefcase',
    sortOrder: 4,
    contentTemplate: [
      'Role: {{customRoleName}}',
      'You are expected to fulfil responsibilities assigned to your role, collaborate with teams, and maintain quality standards.',
      'Working hours and tools will be communicated by your reporting manager / HR.',
      'Use the platform modules granted to your role as per permissions.',
    ].join('\n\n'),
  },
  {
    stepKey: 'salary-structure',
    title: 'Salary Structure',
    icon: 'bi-cash-coin',
    sortOrder: 5,
    contentTemplate: [
      'Currency: {{currency}}',
      'Annual CTC: {{annualCtc}}',
      'Monthly CTC: {{monthlyCtc}}',
      'Gross salary: {{grossSalary}}',
      'Total deductions: {{totalDeductions}}',
      'Net salary: {{netSalary}}',
      'Effective from: {{effectiveFrom}}',
      '{{salaryNotes}}',
      '',
      'Earnings:',
      '{{earningsList}}',
      '',
      'Deductions:',
      '{{deductionsList}}',
    ].join('\n'),
    metaJson: { showSalaryTable: true },
  },
  {
    stepKey: 'benefits',
    title: 'Benefits & Policies',
    icon: 'bi-heart',
    sortOrder: 6,
    contentTemplate: [
      'You are entitled to benefits as per company policy applicable to {{customRoleName}}.',
      'Leave, holidays, and insurance (if any) follow the HR policy handbook.',
      'Policy updates will be communicated through official channels.',
    ].join('\n\n'),
  },
  {
    stepKey: 'confidentiality',
    title: 'Confidentiality',
    icon: 'bi-shield-lock',
    sortOrder: 7,
    contentTemplate: [
      'You shall not disclose confidential information of Swarajya Finance, its clients, or applicants.',
      'Credentials must not be shared. Report suspected misuse immediately.',
      'Obligations survive termination of employment where legally applicable.',
    ].join('\n\n'),
  },
  {
    stepKey: 'acceptance',
    title: 'Final Acceptance',
    icon: 'bi-check2-circle',
    sortOrder: 8,
    contentTemplate: [
      'I, {{fullName}}, confirm that I have read and understood all sections of this Offer Letter (version {{packVersion}}) for the role of {{customRoleName}}.',
      'I accept the terms, job profile, and salary structure presented herein.',
      'Upon acceptance, this record will be stored against my employee profile.',
    ].join('\n\n'),
  },
];
