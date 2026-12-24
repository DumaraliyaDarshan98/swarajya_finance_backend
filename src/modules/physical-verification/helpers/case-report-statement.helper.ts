import type { PhysicalVerification } from '../entities/physical-verification.entity';
import type { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD } from '../interfaces/physical-form-template.interface';
import { visitAddressLabel, visitPartiesLabel } from './visit-workflow.helper';

type CaseOutcome = 'POSITIVE' | 'NEGATIVE' | 'REFER';

const OUTCOME_TEXT: Record<CaseOutcome, string> = {
  POSITIVE: 'found satisfactory (Positive)',
  NEGATIVE: 'found unsatisfactory (Negative)',
  REFER: 'referred for further review (Refer)',
};

function formatDate(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function humanize(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase().replace(/_/g, ' ');
}

function visitRemark(visit: PhysicalVerificationVisit): string {
  const s = visit.fieldAgentSubmission;
  const block = visit.addressType === 'RESIDENTIAL' ? s?.residential : s?.office;
  return [block?.executiveRemark?.trim(), block?.additionalNote?.trim()].filter(Boolean).join(' ');
}

/** Outcome implied by the case data; the sampler's saved final status wins when present. */
function suggestedOutcome(record: PhysicalVerification, visits: PhysicalVerificationVisit[]): CaseOutcome {
  const docs = (record.documentTypeVerifications ?? []).filter((d) => d.documentType || d.fileUrl);
  if (docs.some((d) => d.reviewStatus === 'REJECTED') || visits.some((v) => v.status === 'REJECTED')) {
    return 'NEGATIVE';
  }
  const scores = [
    ...visits.map((v) => v.formMatchPercent),
    ...docs.map((d) => d.verificationForm?.matchPercent),
  ]
    .filter((n) => n != null)
    .map(Number)
    .filter((n) => !Number.isNaN(n));
  if (!scores.length) return 'POSITIVE';
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  if (avg >= PHYSICAL_FORM_AUTO_APPROVE_THRESHOLD) return 'POSITIVE';
  return avg >= 50 ? 'REFER' : 'NEGATIVE';
}

/** One verification statement for the whole case: applicant, field visits, documents and the outcome. */
export function generateCaseReportStatement(
  record: PhysicalVerification,
  visits: PhysicalVerificationVisit[],
  date = new Date(),
): { text: string; outcome: CaseOutcome } {
  const a = record.applicant;
  const applicant = a?.customerName?.trim() || record.customerName?.trim() || 'the applicant';
  const co = record.hasCoApplicant ? record.coApplicant?.customerName?.trim() : '';
  const who = co ? `${applicant} and co-applicant ${co}` : applicant;
  const reqNo = (record.agreementNumber || a?.agreementNumber || '').trim();
  const kind = [record.physicalVerificationType, record.verificationSubCategory]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(' – ');
  const product = (record.product || a?.product || '').trim();

  const paragraphs: string[] = [
    `The ${kind ? `${kind} ` : ''}verification of ${who}${reqNo ? ` (request no. ${reqNo})` : ''}` +
      `${product ? ` for ${product}` : ''} was completed on ${formatDate(date)}.`,
  ];

  if (visits.length) {
    const lines = visits.map((v) => {
      const type = v.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office';
      const parties = visitPartiesLabel(v);
      const address = visitAddressLabel(v);
      const agent = v.assignedFieldAgentName?.trim();
      const match = v.formMatchPercent != null ? ` ${Number(v.formMatchPercent)}% of the checks matched.` : '';
      const remark = visitRemark(v);
      return (
        `${type} visit${parties ? ` for ${parties}` : ''}${address ? ` at ${address}` : ''}` +
        `${agent ? ` was carried out by field agent ${agent}` : ' was carried out'}` +
        ` (status: ${humanize(v.status) || 'Pending'}).${match}${remark ? ` Agent remark: ${remark}` : ''}`
      );
    });
    paragraphs.push(`Field verification — ${visits.length} visit${visits.length === 1 ? '' : 's'}:\n${lines.join('\n')}`);
  }

  const docs = (record.documentTypeVerifications ?? []).filter((d) => d.documentType || d.fileUrl);
  if (docs.length) {
    const verified = docs.filter((d) => d.reviewStatus === 'APPROVED').length;
    const lines = docs.map((d, i) => {
      const name = d.documentType?.trim() || `Document ${i + 1}`;
      const num = d.documentPrimaryKey?.trim() ? ` (${d.documentPrimaryKey.trim()})` : '';
      const state =
        d.reviewStatus === 'APPROVED' ? 'verified' : d.reviewStatus === 'REJECTED' ? 'rejected' : 'pending review';
      const match = d.verificationForm?.matchPercent != null ? `, ${d.verificationForm.matchPercent}% form match` : '';
      const note = d.reviewNote?.trim() ? ` — ${d.reviewNote.trim()}` : '';
      return `${name}${num}: ${state}${match}${note}.`;
    });
    paragraphs.push(`Document verification — ${verified} of ${docs.length} verified:\n${lines.join('\n')}`);
  }

  const outcome = (record.finalStatus as CaseOutcome | null) ?? suggestedOutcome(record, visits);
  paragraphs.push(`Based on the above details, the case is ${OUTCOME_TEXT[outcome]}.`);
  return { text: paragraphs.join('\n\n'), outcome };
}
