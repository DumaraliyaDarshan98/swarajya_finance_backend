import type {
  PhysicalAddressBlock,
  PhysicalReportPayload,
  PhysicalReportVisitAnswer,
  PhysicalReportVisitSummary,
} from '../interfaces/physical-verification.interface';
import { PhysicalVerification } from '../entities/physical-verification.entity';
import { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import { visitAddressLabel, visitPartiesLabel } from './visit-workflow.helper';
import { buildAddressLabelMap } from './party-addresses.helper';
import type { PhysicalFormTemplate } from '../entities/physical-form-template.entity';

function joinCompleteRemarks(
  remarks?: { title?: string; remark?: string }[] | null,
): string {
  if (!Array.isArray(remarks) || !remarks.length) return '';
  return remarks
    .map((r) => {
      const title = r.title?.trim() ?? '';
      const remark = r.remark?.trim() ?? '';
      if (!title && !remark) return '';
      return title && remark ? `${title}: ${remark}` : title || remark;
    })
    .filter(Boolean)
    .join('\n');
}

function formatAnswerValue(value: string | string[] | number | boolean | null | undefined): string {
  if (value == null) return '—';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const text = String(value).trim();
  return text || '—';
}

function addressParts(block?: PhysicalAddressBlock | null): {
  state: string;
  city: string;
} {
  return {
    state: block?.state?.trim() || '',
    city: block?.city?.trim() || '',
  };
}

function looksLikeUploadedFileUrl(value: unknown): boolean {
  const text = String(value ?? '').trim();
  if (!text) return false;
  return (
    /\/physical-verifications\/files\/view\//i.test(text) ||
    /^https?:\/\//i.test(text)
  );
}

function collectPhotos(
  visit: PhysicalVerificationVisit,
  template?: PhysicalFormTemplate | null,
): { label: string; url: string; mapLink?: string }[] {
  const submission = visit.fieldAgentSubmission;
  const entries: { label: string; url: string; mapLink?: string }[] = [];
  const push = (label: string, url?: string | null, mapLink?: string | null) => {
    const u = url?.trim();
    if (u) entries.push({ label, url: u, mapLink: mapLink?.trim() || undefined });
  };

  for (const img of submission?.locationCapture?.images ?? []) {
    push(img.label || 'Location image', img.url, img.mapLink);
  }

  const fieldMeta = new Map<string, { label: string; type: string }>();
  for (const section of template?.sections ?? []) {
    for (const field of section.fields ?? []) {
      fieldMeta.set(field.id, {
        label: field.label?.trim() || field.id,
        type: field.type,
      });
    }
  }
  const answers = visit.customFormAnswers ?? {};
  for (const [fieldId, raw] of Object.entries(answers)) {
    const meta = fieldMeta.get(fieldId);
    if (meta?.type === 'file' || looksLikeUploadedFileUrl(raw)) {
      push(meta?.label || 'Uploaded file', String(raw ?? ''));
    }
  }

  const photos =
    visit.addressType === 'RESIDENTIAL'
      ? submission?.residential?.photos
      : submission?.office?.photos;
  if (photos) {
    push('Location selfie', photos.locationSelfie);
    push('Name plate selfie', photos.namePlateSelfie);
    push('Front view', photos.frontView);
    push('Left side view', photos.leftSideView);
    push('Right side view', photos.rightSideView);
    push('Selfie with owner', photos.selfieWithOwner);
    push('Visiting card', photos.visitingCard);
  }
  return entries;
}

function buildAnswers(
  visit: PhysicalVerificationVisit,
  template?: PhysicalFormTemplate | null,
): PhysicalReportVisitAnswer[] {
  const answers = visit.customFormAnswers ?? {};
  const fieldMeta = new Map<
    string,
    { label: string; sectionTitle: string; type: string }
  >();
  for (const section of template?.sections ?? []) {
    for (const field of section.fields ?? []) {
      fieldMeta.set(field.id, {
        label: field.label?.trim() || field.id,
        sectionTitle: section.title?.trim() || '',
        type: field.type,
      });
    }
  }

  return Object.entries(answers).map(([fieldId, raw]) => {
    const meta = fieldMeta.get(fieldId);
    const isFile = meta?.type === 'file' || looksLikeUploadedFileUrl(raw);
    return {
      fieldId,
      label: meta?.label || fieldId,
      value: formatAnswerValue(raw),
      sectionTitle: meta?.sectionTitle || undefined,
      isFile,
    };
  });
}

function buildVisitSummaries(
  visits: PhysicalVerificationVisit[],
  template?: PhysicalFormTemplate | null,
): PhysicalReportVisitSummary[] {
  return visits.map((visit) => {
    const submission = visit.fieldAgentSubmission;
    const block =
      visit.addressType === 'RESIDENTIAL'
        ? submission?.residential
        : submission?.office;
    const geo = block?.addressGeo;
    const agentLoc = submission?.agentLocation;

    return {
      visitId: visit.id,
      addressType: visit.addressType === 'RESIDENTIAL' ? 'Residential' : 'Office',
      addressLabel: visitAddressLabel(visit),
      partiesLabel: visitPartiesLabel(visit) || undefined,
      status: visit.status,
      assignedFieldAgentName: visit.assignedFieldAgentName,
      formMatchPercent:
        visit.formMatchPercent != null ? Number(visit.formMatchPercent) : null,
      formAutoApproved: !!visit.formAutoApproved,
      answers: buildAnswers(visit, template),
      executiveRemark: block?.executiveRemark?.trim() || null,
      additionalNote: block?.additionalNote?.trim() || null,
      submittedAt: submission?.submittedAt || submission?.savedAt || null,
      latitude: geo?.latitude || agentLoc?.latitude || null,
      longitude: geo?.longitude || agentLoc?.longitude || null,
      mapUrl: submission?.locationCapture?.mapUrl || null,
      photos: collectPhotos(visit, template),
      statement: visit.formStatement?.text?.trim() || null,
    };
  });
}

function overallStatusFromVisits(visits: PhysicalVerificationVisit[]): {
  overallStatus: string;
  autoApproved: boolean;
  averageMatchPercent: number | null;
} {
  if (!visits.length) {
    return { overallStatus: 'Completed', autoApproved: false, averageMatchPercent: null };
  }
  const matches = visits
    .map((v) => (v.formMatchPercent != null ? Number(v.formMatchPercent) : null))
    .filter((n): n is number => n != null && !Number.isNaN(n));
  const averageMatchPercent = matches.length
    ? Math.round((matches.reduce((a, b) => a + b, 0) / matches.length) * 100) / 100
    : null;
  const autoApproved = visits.every((v) => !!v.formAutoApproved);
  const allApproved = visits.every((v) =>
    ['APPROVED', 'REPORT_GENERATED'].includes(v.status),
  );
  let overallStatus = 'Completed';
  if (autoApproved) overallStatus = 'Auto Approved';
  else if (allApproved) overallStatus = 'Approved';
  else if (visits.some((v) => v.status === 'REJECTED')) overallStatus = 'Rejected';
  return { overallStatus, autoApproved, averageMatchPercent };
}

export function buildPhysicalReport(
  record: PhysicalVerification,
  visits: PhysicalVerificationVisit[] = [],
  template?: PhysicalFormTemplate | null,
): PhysicalReportPayload {
  const a = record.applicant;
  const residential = addressParts(a?.residential);
  const office = addressParts(a?.office);
  const state = residential.state || office.state || '';
  const city = residential.city || office.city || record.city || '';

  const labels = buildAddressLabelMap(record);
  const labelFor = (key?: string | null) => (key ? labels.get(key) : undefined);

  const completeRemarks = Array.isArray(record.completeRemarks)
    ? record.completeRemarks
        .map((r) => ({
          title: r.title?.trim() ?? '',
          remark: r.remark?.trim() ?? '',
          addressKey: r.addressKey ?? null,
          addressLabel: labelFor(r.addressKey),
        }))
        .filter((r) => r.title || r.remark)
    : [];

  const trigger =
    joinCompleteRemarks(completeRemarks) ||
    record.completeRemark?.trim() ||
    '';

  const documents = (record.documentTypeVerifications ?? []).map((d) => ({
    documentType: d.documentType || '',
    documentPrimaryKey: d.documentPrimaryKey || '',
    remark: d.remark || '',
    fileName: d.fileName || '',
    fileUrl: d.fileUrl,
    addressKey: d.addressKey ?? null,
    addressLabel: labelFor(d.addressKey),
    reviewStatus: d.reviewStatus,
    reviewNote: d.reviewNote ?? null,
    formName: d.verificationForm?.templateName ?? null,
    formAnswers: d.verificationForm?.answerRows ?? [],
    formMatchPercent: d.verificationForm?.matchPercent ?? null,
    statement: d.verificationForm?.statement?.text?.trim() || null,
  }));

  const visitSummaries = buildVisitSummaries(visits, template);
  const summary = overallStatusFromVisits(visits);
  const verifierNames = [
    ...new Set(
      visits
        .map((v) => v.assignedFieldAgentName?.trim())
        .filter((n): n is string => !!n),
    ),
  ].join(', ');

  const now = new Date();
  const reportDate = now.toLocaleDateString('en-GB');

  return {
    caseDetails: {
      requestNumber: record.agreementNumber || a?.agreementNumber || '',
      verificationType: record.physicalVerificationType || '',
      verificationSubCategory: record.verificationSubCategory || '',
      product: record.product || a?.product || '',
      priority: record.priority || 'MEDIUM',
      state: state || '',
      city: city || '',
      clientName: (record as any).client?.companyName || undefined,
    },
    trigger,
    completeRemarks,
    documents,
    visits: visitSummaries,
    finalReport: {
      finalStatus: record.finalStatus ?? null,
      finalStatusRemark: record.finalStatusRemark ?? null,
      finalStatusBy: record.finalStatusByName ?? null,
      finalStatusAt: record.finalStatusAt ? new Date(record.finalStatusAt).toISOString() : null,
      overallStatus: summary.overallStatus,
      reportDate,
      generatedAt: now.toISOString(),
      verifierNames: verifierNames || record.assignedFieldAgentName || '',
      autoApproved: summary.autoApproved,
      averageMatchPercent: summary.averageMatchPercent,
      statement: record.reportStatement?.text?.trim() || null,
      statementBy: record.reportStatement?.generatedByName ?? null,
    },
  };
}
