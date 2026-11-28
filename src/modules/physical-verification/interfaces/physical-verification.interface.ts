export type PhysicalVerificationStatus =
  | 'DRAFT'
  | 'IN_PROGRESS'
  | 'PARTIAL_ASSIGNED'
  | 'ASSIGNED'
  | 'AGENT_ASSIGNED'
  | 'AGENT_DRAFT'
  | 'AGENT_SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'REPORT_GENERATED'
  | 'FAILED'
  | 'ON_HOLD'
  | 'CANCEL';

export type { FieldAgentSubmission } from './field-agent-submission.interface';

export interface PhysicalAddressBlock {
  flatPlotNo?: string;
  buildingName?: string;
  landmark: string;
  state: string;
  city: string;
  pincode: string;
  businessName?: string;
  /** Legacy combined address; kept for older records / visit snapshots. */
  address?: string;
}

export interface PhysicalPartyDetails {
  customerName: string;
  agreementNumber?: string;
  product?: string;
  primaryMobile?: string;
  secondaryMobile?: string;
  email?: string;
  secondaryEmail?: string;
  /** Legacy aliases */
  mobile?: string;
  alternateNumber?: string;
  hasResidentialAddress: boolean;
  hasOfficeAddress: boolean;
  residential: PhysicalAddressBlock;
  office: PhysicalAddressBlock;
}

export interface DocumentTypeVerification {
  documentType: string;
  documentPrimaryKey: string;
  remark: string;
  fileName: string;
  fileUrl?: string;
}

export interface PhysicalReportVisitAnswer {
  fieldId: string;
  label: string;
  value: string;
  sectionTitle?: string;
  /** True when answer stores an uploaded file URL. */
  isFile?: boolean;
}

export interface PhysicalReportVisitSummary {
  visitId: string;
  addressType: 'Residential' | 'Office';
  addressLabel: string;
  status: string;
  assignedFieldAgentName?: string | null;
  formMatchPercent?: number | null;
  formAutoApproved?: boolean;
  answers: PhysicalReportVisitAnswer[];
  executiveRemark?: string | null;
  additionalNote?: string | null;
  submittedAt?: string | null;
  latitude?: string | null;
  longitude?: string | null;
  mapUrl?: string | null;
  photos: { label: string; url: string; mapLink?: string }[];
}

export interface PhysicalReportPayload {
  caseDetails: {
    requestNumber: string;
    verificationType: string;
    verificationSubCategory: string;
    product: string;
    priority: string;
    state: string;
    city: string;
    clientName?: string;
  };
  trigger: string;
  completeRemarks: { title: string; remark: string }[];
  documents: {
    documentType: string;
    documentPrimaryKey: string;
    remark: string;
    fileName: string;
    fileUrl?: string;
  }[];
  visits: PhysicalReportVisitSummary[];
  finalReport: {
    overallStatus: string;
    reportDate: string;
    generatedAt: string;
    verifierNames: string;
    autoApproved: boolean;
    averageMatchPercent: number | null;
  };
}
