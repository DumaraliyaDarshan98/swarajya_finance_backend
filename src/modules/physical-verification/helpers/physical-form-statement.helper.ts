import type {
  PhysicalFormAnswers,
  PhysicalFormField,
  PhysicalFormSection,
} from '../interfaces/physical-form-template.interface';
import type { PhysicalReportVisitAnswer } from '../interfaces/physical-verification.interface';
import { flattenTemplateFields, scoreFormAnswers } from './physical-form-score.helper';

export interface StatementTemplateLike {
  name?: string;
  sections: PhysicalFormSection[];
  statementTemplate?: string | null;
  autoApproveThreshold?: number | string | null;
}

export interface StatementContext {
  subject: 'DOCUMENT' | 'VISIT';
  requestNumber?: string | null;
  applicantName?: string | null;
  coApplicantName?: string | null;
  documentType?: string | null;
  documentNumber?: string | null;
  /** Visit: "Residential" / "Office". */
  addressType?: string | null;
  address?: string | null;
  agentName?: string | null;
  reviewerName?: string | null;
  date?: Date;
}

/** Placeholders usable in a template's statement wording besides field labels. */
export const STATEMENT_CONTEXT_TOKENS = [
  'applicant_name',
  'co_applicant_name',
  'request_number',
  'document_type',
  'document_number',
  'address_type',
  'address',
  'agent_name',
  'reviewer_name',
  'date',
  'match_percent',
  'matched_checks',
  'total_checks',
  'outcome',
] as const;

const DASH = '—';

function optionLabel(field: PhysicalFormField | undefined, value: string): string {
  const opt = field?.options?.find((o) => o.value === value);
  return opt?.label?.trim() || value;
}

function isUploadedFile(field: PhysicalFormField | undefined, raw: unknown): boolean {
  if (field?.type === 'file') return true;
  const text = String(raw ?? '').trim();
  return /\/physical-verifications\/files\/view\//i.test(text);
}

/** Human-readable value: option labels instead of codes, Yes/No for booleans. */
export function formatFieldValue(field: PhysicalFormField | undefined, raw: unknown): string {
  if (raw == null) return DASH;
  if (Array.isArray(raw)) {
    const parts = raw.map((v) => optionLabel(field, String(v).trim())).filter(Boolean);
    return parts.length ? parts.join(', ') : DASH;
  }
  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  const text = String(raw).trim();
  if (!text) return DASH;
  return field && ['select', 'radio'].includes(field.type) ? optionLabel(field, text) : text;
}

function hasValue(raw: unknown): boolean {
  if (raw == null) return false;
  if (Array.isArray(raw)) return raw.some((v) => String(v ?? '').trim());
  return String(raw).trim() !== '';
}

/** Label / value rows in template order (answers without a field are appended at the end). */
export function buildAnswerRows(
  sections: PhysicalFormSection[],
  answers: PhysicalFormAnswers,
): PhysicalReportVisitAnswer[] {
  const rows: PhysicalReportVisitAnswer[] = [];
  const seen = new Set<string>();
  const ordered = (sections ?? []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const section of ordered) {
    const fields = (section.fields ?? []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const field of fields) {
      seen.add(field.id);
      const raw = answers?.[field.id];
      if (!hasValue(raw)) continue;
      rows.push({
        fieldId: field.id,
        label: field.label?.trim() || field.id,
        value: formatFieldValue(field, raw),
        sectionTitle: section.title?.trim() || undefined,
        isFile: isUploadedFile(field, raw),
      });
    }
  }
  for (const [fieldId, raw] of Object.entries(answers ?? {})) {
    if (seen.has(fieldId) || !hasValue(raw)) continue;
    rows.push({
      fieldId,
      label: fieldId,
      value: formatFieldValue(undefined, raw),
      isFile: isUploadedFile(undefined, raw),
    });
  }
  return rows;
}

type Outcome = { key: 'POSITIVE' | 'REFER' | 'NEGATIVE' | 'RECORDED'; text: string };

function outcomeFor(
  subject: StatementContext['subject'],
  score: { total: number; percent: number },
  threshold: number,
  missingRequired: number,
): Outcome {
  const noun = subject === 'DOCUMENT' ? 'document' : 'visit';
  if (!score.total) {
    return missingRequired
      ? { key: 'REFER', text: `Some mandatory details were not recorded, so the ${noun} is referred for further review.` }
      : { key: 'RECORDED', text: 'The details above are recorded as observed during verification.' };
  }
  if (score.percent >= threshold && !missingRequired) {
    return { key: 'POSITIVE', text: `Based on the recorded details, the ${noun} verification is found satisfactory (Positive).` };
  }
  if (score.percent >= 50) {
    return { key: 'REFER', text: `Based on the recorded details, the ${noun} verification needs further review (Refer).` };
  }
  return { key: 'NEGATIVE', text: `Based on the recorded details, the ${noun} verification is found unsatisfactory (Negative).` };
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function openingLine(ctx: StatementContext, date: string): string {
  const who = ctx.applicantName?.trim()
    ? `${ctx.applicantName.trim()}${ctx.coApplicantName?.trim() ? ` and ${ctx.coApplicantName.trim()}` : ''}`
    : 'the applicant';
  const req = ctx.requestNumber?.trim() ? ` (request no. ${ctx.requestNumber.trim()})` : '';
  if (ctx.subject === 'DOCUMENT') {
    const doc = ctx.documentType?.trim() || 'document';
    const num = ctx.documentNumber?.trim() ? ` bearing number ${ctx.documentNumber.trim()}` : '';
    const by = ctx.reviewerName?.trim() ? ` by ${ctx.reviewerName.trim()}` : '';
    return `The ${doc}${num} submitted for ${who}${req} was verified${by} on ${date}.`;
  }
  const kind = ctx.addressType?.trim() ? `${ctx.addressType.trim().toLowerCase()} ` : '';
  const at = ctx.address?.trim() ? ` at ${ctx.address.trim()}` : '';
  const by = ctx.agentName?.trim() ? ` by field agent ${ctx.agentName.trim()}` : '';
  return `A ${kind}field visit${at} was carried out${by} for ${who}${req}, with details recorded on ${date}.`;
}

function autoStatement(
  template: StatementTemplateLike,
  answers: PhysicalFormAnswers,
  ctx: StatementContext,
  date: string,
  score: ReturnType<typeof scoreFormAnswers>,
  threshold: number,
  missing: string[],
  outcome: Outcome,
): string {
  const paragraphs: string[] = [openingLine(ctx, date)];

  const sections = (template.sections ?? []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const section of sections) {
    const parts: string[] = [];
    for (const field of (section.fields ?? []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
      const raw = answers?.[field.id];
      if (!hasValue(raw)) continue;
      const label = (field.label?.trim() || field.id).replace(/[:?]\s*$/, '');
      const value = isUploadedFile(field, raw) ? 'supporting file uploaded' : formatFieldValue(field, raw);
      parts.push(`${label}: ${value}`);
    }
    if (parts.length) {
      paragraphs.push(`${section.title?.trim() || 'Details'} — ${parts.join('; ')}.`);
    }
  }

  if (score.total) {
    const fieldsById = new Map(flattenTemplateFields(template.sections).map((f) => [f.id, f]));
    const mismatches = Object.entries(score.details)
      .filter(([, ok]) => !ok)
      .map(([id]) => {
        const field = fieldsById.get(id);
        const expected = (field?.options ?? []).filter((o) => o.isCorrect).map((o) => o.label?.trim() || o.value);
        const given = hasValue(answers?.[id]) ? formatFieldValue(field, answers[id]) : 'not answered';
        return `${field?.label?.trim() || id} (recorded "${given}", expected "${expected.join(' / ')}")`;
      });
    let check = `${score.matched} of ${score.total} verification checks matched the expected answers (${score.percent}%, required ${threshold}%).`;
    if (mismatches.length) check += ` Points of difference: ${mismatches.join('; ')}.`;
    paragraphs.push(check);
  }

  if (missing.length) {
    paragraphs.push(`Mandatory details not recorded: ${missing.join(', ')}.`);
  }

  paragraphs.push(outcome.text);
  return paragraphs.join('\n\n');
}

const normalizeToken = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[?:]$/, '');

function fillCustomTemplate(
  text: string,
  template: StatementTemplateLike,
  answers: PhysicalFormAnswers,
  ctx: StatementContext,
  date: string,
  score: ReturnType<typeof scoreFormAnswers>,
  outcome: Outcome,
): string {
  const fields = flattenTemplateFields(template.sections);
  const byKey = new Map<string, PhysicalFormField>();
  for (const f of fields) {
    byKey.set(normalizeToken(f.id), f);
    if (f.label?.trim()) byKey.set(normalizeToken(f.label), f);
  }
  const context: Record<string, string> = {
    applicant_name: ctx.applicantName?.trim() || '',
    co_applicant_name: ctx.coApplicantName?.trim() || '',
    request_number: ctx.requestNumber?.trim() || '',
    document_type: ctx.documentType?.trim() || '',
    document_number: ctx.documentNumber?.trim() || '',
    address_type: ctx.addressType?.trim() || '',
    address: ctx.address?.trim() || '',
    agent_name: ctx.agentName?.trim() || '',
    reviewer_name: ctx.reviewerName?.trim() || '',
    date,
    match_percent: score.total ? `${score.percent}%` : '',
    matched_checks: score.total ? String(score.matched) : '',
    total_checks: score.total ? String(score.total) : '',
    outcome: outcome.key === 'RECORDED' ? '' : outcome.key.charAt(0) + outcome.key.slice(1).toLowerCase(),
  };
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, token: string) => {
    const key = normalizeToken(token);
    const ctxKey = key.replace(/[\s-]+/g, '_');
    if (ctxKey in context) return context[ctxKey] || DASH;
    const field = byKey.get(key);
    if (!field) return DASH;
    const raw = answers?.[field.id];
    if (!hasValue(raw)) return DASH;
    return isUploadedFile(field, raw) ? 'file uploaded' : formatFieldValue(field, raw);
  });
}

/** Missing required field labels for the given answers. */
export function missingRequiredLabels(
  sections: PhysicalFormSection[],
  answers: PhysicalFormAnswers,
): string[] {
  return flattenTemplateFields(sections)
    .filter((f) => f.required && !hasValue(answers?.[f.id]))
    .map((f) => f.label?.trim() || f.id);
}

/** Composes the verification statement from a filled form. */
export function generateFormStatement(
  template: StatementTemplateLike,
  answers: PhysicalFormAnswers,
  ctx: StatementContext,
): { text: string; matchPercent: number | null; outcome: Outcome['key'] } {
  const date = formatDate(ctx.date ?? new Date());
  const threshold = Number(template.autoApproveThreshold) || 85;
  const score = scoreFormAnswers(template.sections, answers ?? {});
  const missing = missingRequiredLabels(template.sections, answers ?? {});
  const outcome = outcomeFor(ctx.subject, score, threshold, missing.length);
  const custom = template.statementTemplate?.trim();
  const text = custom
    ? fillCustomTemplate(custom, template, answers ?? {}, ctx, date, score, outcome)
    : autoStatement(template, answers ?? {}, ctx, date, score, threshold, missing, outcome);
  return { text, matchPercent: score.total ? score.percent : null, outcome: outcome.key };
}
