import type { PhysicalVerificationStatus } from '../../physical-verification/interfaces/physical-verification.interface';

export const CALL_LANGUAGES = ['en', 'hi', 'gu'] as const;
export type CallLanguage = (typeof CALL_LANGUAGES)[number];

export const CALL_LANGUAGE_LABELS: Record<CallLanguage, string> = {
  en: 'English',
  hi: 'Hindi',
  gu: 'Gujarati',
};

/** Statuses that may trigger an automatic call. DRAFT, CANCEL and FAILED never do. */
export const CALL_TRIGGER_STATUSES: PhysicalVerificationStatus[] = [
  'IN_PROGRESS',
  'PARTIAL_ASSIGNED',
  'ASSIGNED',
  'AGENT_ASSIGNED',
  'AGENT_DRAFT',
  'AGENT_SUBMITTED',
  'APPROVED',
  'REJECTED',
  'REPORT_GENERATED',
  'ON_HOLD',
];

export const BLOCKED_TRIGGER_STATUSES: PhysicalVerificationStatus[] = ['DRAFT', 'CANCEL', 'FAILED'];

export type RepeatPolicy = 'ONCE_PER_CASE' | 'EVERY_TRANSITION';

export type QuestionnairePublicationStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type QuestionInputType = 'DTMF_SINGLE' | 'DTMF_MULTI';

export type CallSessionStatus =
  | 'QUEUED'
  | 'DIALING'
  | 'IN_CALL'
  | 'RETRY_SCHEDULED'
  | 'COMPLETED'
  | 'FAILED'
  | 'SUPPRESSED'
  | 'CANCELLED';

export const OPEN_SESSION_STATUSES: CallSessionStatus[] = ['QUEUED', 'DIALING', 'IN_CALL', 'RETRY_SCHEDULED'];

export type QuestionnaireRunStatus =
  | 'NOT_APPLICABLE'
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'INCOMPLETE';

export type CallSessionOrigin = 'AUTO' | 'MANUAL' | 'RECALL';

export type CallResponseStatus = 'ANSWERED' | 'INVALID' | 'NO_INPUT' | 'SKIPPED' | 'FAILED';

export type RecordingDownloadStatus = 'PENDING' | 'DOWNLOADING' | 'DOWNLOADED' | 'FAILED' | 'PURGED';

export type ConsentStatus = 'OPTED_IN' | 'OPTED_OUT' | 'DNC';

export type StatusEventProcessing = 'PENDING' | 'PROCESSING' | 'PROCESSED' | 'SKIPPED' | 'FAILED';

/** Language → text, e.g. { en: 'Welcome', hi: 'स्वागत है' }. */
export type LocalizedText = Partial<Record<CallLanguage, string>>;

export const QUESTIONNAIRE_MESSAGE_KEYS = [
  'disclosure',
  'intro',
  'closing',
  'invalidInput',
  'noInput',
  'incomplete',
] as const;
export type QuestionnaireMessageKey = (typeof QUESTIONNAIRE_MESSAGE_KEYS)[number];

export interface QuestionnaireMessages {
  disclosure?: LocalizedText;
  intro?: LocalizedText;
  closing?: LocalizedText;
  invalidInput?: LocalizedText;
  noInput?: LocalizedText;
  incomplete?: LocalizedText;
  /** Uploaded audio (file in CALL_PROMPTS_ROOT) played instead of TTS, per message and language. */
  audio?: Partial<Record<QuestionnaireMessageKey, LocalizedText>>;
}

export interface QuestionnaireSnapshotOption {
  digit: string;
  label: string;
  value: string;
  nextQuestionKey: string | null;
  isTerminal: boolean;
  marksOptOut: boolean;
}

export interface QuestionnaireSnapshotQuestion {
  id: string;
  key: string;
  title: string;
  order: number;
  inputType: QuestionInputType;
  numDigits: number;
  isRequired: boolean;
  timeoutSeconds: number;
  maxAttempts: number;
  translations: Partial<Record<CallLanguage, { text: string; audioFile: string | null }>>;
  options: QuestionnaireSnapshotOption[];
}

/** Immutable copy of a published questionnaire stored on every call session. */
export interface QuestionnaireSnapshot {
  questionnaireId: string;
  familyId: string;
  version: number;
  name: string;
  defaultLanguage: CallLanguage;
  languages: CallLanguage[];
  messages: QuestionnaireMessages;
  questions: QuestionnaireSnapshotQuestion[];
}
