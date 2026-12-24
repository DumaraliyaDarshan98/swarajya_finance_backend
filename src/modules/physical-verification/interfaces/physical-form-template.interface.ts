export type PhysicalFormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'email'
  | 'tel'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'file';

export interface PhysicalFormFieldOption {
  label: string;
  value: string;
  /** Super Admin marks expected answer(s). Hidden from field agents. */
  isCorrect?: boolean;
}

export interface PhysicalFormField {
  id: string;
  label: string;
  type: PhysicalFormFieldType;
  required: boolean;
  placeholder?: string;
  order: number;
  options?: PhysicalFormFieldOption[];
}

export interface PhysicalFormSection {
  id: string;
  title: string;
  description?: string;
  order: number;
  fields: PhysicalFormField[];
}

export type PhysicalFormAnswers = Record<string, string | string[] | number | boolean | null>;

/** FIELD_VISIT: filled by the field agent at the address. DOCUMENT: filled by the sampler per document. */
export const PHYSICAL_FORM_SCOPES = ['FIELD_VISIT', 'DOCUMENT'] as const;
export type PhysicalFormScope = (typeof PHYSICAL_FORM_SCOPES)[number];

/** Narrative statement composed from a filled form; shown in the final report. */
export interface PhysicalFormStatement {
  text: string;
  generatedAt: string;
  generatedByUserId?: string | null;
  generatedByName?: string | null;
  /** True once a reviewer changed the generated text by hand. */
  edited?: boolean;
}

export const PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD = 85;

export const PHYSICAL_FORM_FIELD_TYPES: PhysicalFormFieldType[] = [
  'text',
  'textarea',
  'number',
  'date',
  'email',
  'tel',
  'select',
  'radio',
  'checkbox',
  'file',
];
