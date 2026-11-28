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
