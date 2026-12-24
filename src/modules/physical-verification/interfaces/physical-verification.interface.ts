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
import type { PhysicalFormAnswers, PhysicalFormStatement } from './physical-form-template.interface';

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

export type PhysicalAddressKind = 'RESIDENTIAL' | 'OFFICE';

/** One visit address of a party; remarks / documents link to it via `key`. */
export interface PhysicalPartyAddress extends PhysicalAddressBlock {
  key: string;
  addressType: PhysicalAddressKind;
  /** Optional pinned coordinates supplied with the address. */
  latitude?: number | null;
  longitude?: number | null;
}

export type PhysicalPartyRole = 'APPLICANT' | 'CO_APPLICANT';

/** Extra context stored on a visit's address snapshot. */
export interface PhysicalVisitAddressSnapshot extends PhysicalAddressBlock {
  /** Party address keys merged into this visit (same address → one visit). */
  addressKeys?: string[];
  parties?: {
    role: PhysicalPartyRole;
    name: string;
    addressKey: string;
    label: string;
    /** This party's own address when merged by proximity (exact matches share the visit address). */
    address?: PhysicalAddressBlock;
    latitude?: number | null;
    longitude?: number | null;
  }[];
  /** Visit location used for grouping / routing; null when the address could not be located precisely. */
  latitude?: number | null;
  longitude?: number | null;
  geoSource?: 'PINNED' | 'GEOCODED' | null;
  /** How addresses were combined: EXACT (same address) or PROXIMITY (within 500 m). */
  groupedBy?: 'EXACT' | 'PROXIMITY' | null;
  groupedDistanceMeters?: number;
  remarks?: { title: string; remark: string }[];
  documents?: {
    documentType: string;
    documentPrimaryKey: string;
    remark: string;
    fileName: string;
    fileUrl?: string;
  }[];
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
  /** Legacy single residential / office; mirrors the first address of each type. */
  residential: PhysicalAddressBlock;
  office: PhysicalAddressBlock;
  /** All visit addresses (multiple residential and office allowed). */
  addresses?: PhysicalPartyAddress[];
}

export type DocumentReviewStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

/** Sampler-filled verification form (form builder, scope DOCUMENT) for one document. */
export interface DocumentVerificationForm {
  templateId: string;
  templateName: string;
  answers: PhysicalFormAnswers;
  /** Label / value snapshot so the report stays readable if the template changes later. */
  answerRows: PhysicalReportVisitAnswer[];
  matchPercent?: number | null;
  statement?: PhysicalFormStatement | null;
  savedAt: string;
  savedByUserId?: string | null;
  savedByName?: string | null;
}

export interface DocumentTypeVerification {
  documentType: string;
  documentPrimaryKey: string;
  remark: string;
  fileName: string;
  fileUrl?: string;
  /** Party address this document belongs to; null = case level. */
  addressKey?: string | null;
  /** Sampler / back-office review of this document. Missing = PENDING. */
  reviewStatus?: DocumentReviewStatus;
  reviewNote?: string | null;
  reviewedByUserId?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  verificationForm?: DocumentVerificationForm | null;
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
  /** e.g. "Applicant · Residential 1, Co-applicant · Residential 1" */
  partiesLabel?: string;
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
  statement?: string | null;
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
  completeRemarks: { title: string; remark: string; addressKey?: string | null; addressLabel?: string }[];
  documents: {
    documentType: string;
    documentPrimaryKey: string;
    remark: string;
    fileName: string;
    fileUrl?: string;
    addressKey?: string | null;
    addressLabel?: string;
    reviewStatus?: DocumentReviewStatus;
    reviewNote?: string | null;
    formName?: string | null;
    formAnswers?: PhysicalReportVisitAnswer[];
    formMatchPercent?: number | null;
    statement?: string | null;
  }[];
  visits: PhysicalReportVisitSummary[];
  finalReport: {
    /** POSITIVE / NEGATIVE / REFER chosen by the sampler. */
    finalStatus?: string | null;
    finalStatusRemark?: string | null;
    finalStatusBy?: string | null;
    finalStatusAt?: string | null;
    overallStatus: string;
    reportDate: string;
    generatedAt: string;
    verifierNames: string;
    autoApproved: boolean;
    averageMatchPercent: number | null;
    /** Overall verification statement for the whole case. */
    statement?: string | null;
    statementBy?: string | null;
  };
}
