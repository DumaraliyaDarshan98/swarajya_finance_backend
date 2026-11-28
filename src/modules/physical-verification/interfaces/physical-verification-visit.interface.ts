export type PhysicalVisitAddressType = 'RESIDENTIAL' | 'OFFICE';

export type PhysicalVerificationPriority = 'HIGH' | 'MEDIUM' | 'LOW';

export interface VisitLocationCaptureImage {
  id: string;
  label: string;
  url: string;
  mapLink?: string;
}

export interface VisitLocationCapture {
  mapUrl: string;
  latitude: string;
  longitude: string;
  capturedAt: string;
  images: VisitLocationCaptureImage[];
}

export interface VisitFieldAgentSubmission {
  agentLocation: import('./field-agent-submission.interface').GeoLocation | null;
  agentTracking?: import('./field-agent-submission.interface').AgentDrivingTracking | null;
  residential: import('./field-agent-submission.interface').HomeAddressVerification | null;
  office: import('./field-agent-submission.interface').OfficeAddressVerification | null;
  /** Auto-captured map + surrounding location images (5–10). */
  locationCapture?: VisitLocationCapture | null;
  savedAt?: string;
  submittedAt?: string;
}
