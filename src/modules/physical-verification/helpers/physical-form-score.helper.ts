import type {
  PhysicalFormAnswers,
  PhysicalFormField,
  PhysicalFormSection,
} from '../interfaces/physical-form-template.interface';

function normalizeScalar(value: unknown): string {
  if (value == null) return '';
  return String(value).trim();
}

function normalizeList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => normalizeScalar(v)).filter(Boolean).sort();
  }
  const single = normalizeScalar(value);
  return single ? [single] : [];
}

function correctValues(field: PhysicalFormField): string[] {
  return (field.options ?? [])
    .filter((o) => !!o.isCorrect)
    .map((o) => normalizeScalar(o.value))
    .filter(Boolean)
    .sort();
}

export function isChoiceField(type: string): boolean {
  return type === 'select' || type === 'radio' || type === 'checkbox';
}

export function flattenTemplateFields(sections: PhysicalFormSection[]): PhysicalFormField[] {
  return (sections ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .flatMap((s) =>
      (s.fields ?? [])
        .slice()
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    );
}

export function validateRequiredAnswers(
  sections: PhysicalFormSection[],
  answers: PhysicalFormAnswers,
): string[] {
  const errors: string[] = [];
  for (const field of flattenTemplateFields(sections)) {
    if (!field.required) continue;
    const value = answers?.[field.id];
    if (field.type === 'checkbox') {
      if (!normalizeList(value).length) {
        errors.push(`${field.label || field.id} is required`);
      }
    } else if (!normalizeScalar(value)) {
      errors.push(`${field.label || field.id} is required`);
    }
  }
  return errors;
}

export function scoreFormAnswers(
  sections: PhysicalFormSection[],
  answers: PhysicalFormAnswers,
): { matched: number; total: number; percent: number; details: Record<string, boolean> } {
  const details: Record<string, boolean> = {};
  let matched = 0;
  let total = 0;

  for (const field of flattenTemplateFields(sections)) {
    if (!isChoiceField(field.type)) continue;
    const expected = correctValues(field);
    if (!expected.length) continue;

    total += 1;
    const given =
      field.type === 'checkbox'
        ? normalizeList(answers?.[field.id])
        : [normalizeScalar(answers?.[field.id])].filter(Boolean);

    // Checkbox: the exact set of correct options. Select / radio: any option marked correct.
    const ok =
      field.type === 'checkbox'
        ? given.length === expected.length && given.every((v, i) => v === expected[i])
        : given.length === 1 && expected.includes(given[0]);

    details[field.id] = ok;
    if (ok) matched += 1;
  }

  const percent = total === 0 ? 0 : Math.round((matched / total) * 10000) / 100;
  return { matched, total, percent, details };
}

/** Strip correct-answer flags before sending template to field agents. */
export function sanitizeTemplateForAgent(
  sections: PhysicalFormSection[],
): PhysicalFormSection[] {
  return (sections ?? []).map((section) => ({
    ...section,
    fields: (section.fields ?? []).map((field) => ({
      ...field,
      options: (field.options ?? []).map(({ label, value }) => ({ label, value })),
    })),
  }));
}
