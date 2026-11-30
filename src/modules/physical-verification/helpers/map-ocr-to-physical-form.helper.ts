/**
 * Map physical-form OCR payloads into a physical verification draft shape.
 * Prefers dedicated suggestedForm from /extract-physical-form; falls back to heuristic keys.
 * User reviews/edits in the preview UI before save.
 */

export type PhysicalExtractSuggestedForm = {
  physicalVerificationType: string;
  verificationSubCategory: string;
  fiType: string;
  requestNumber: string;
  product: string;
  applicant: {
    customerName: string;
    primaryMobile: string;
    secondaryMobile: string;
    email: string;
    secondaryEmail: string;
    hasResidentialAddress: boolean;
    hasOfficeAddress: boolean;
    residential: {
      flatPlotNo: string;
      buildingName: string;
      landmark: string;
      state: string;
      city: string;
      pincode: string;
      businessName: string;
      address: string;
    };
    office: {
      flatPlotNo: string;
      buildingName: string;
      landmark: string;
      state: string;
      city: string;
      pincode: string;
      businessName: string;
      address: string;
    };
  };
  hasCoApplicant: boolean;
  coApplicant?: PhysicalExtractSuggestedForm['applicant'] | null;
  completeRemarks: { title: string; remark: string }[];
  documentTypeVerifications: {
    documentType: string;
    documentPrimaryKey: string;
    remark: string;
    fileName: string;
    fileUrl: string;
  }[];
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pickString(
  data: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const direct = data[key];
    if (direct != null && String(direct).trim()) return String(direct).trim();
    const lowerKey = Object.keys(data).find((k) => k.toLowerCase() === key.toLowerCase());
    if (lowerKey && data[lowerKey] != null && String(data[lowerKey]).trim()) {
      return String(data[lowerKey]).trim();
    }
  }
  return '';
}

function digits(value: string, max: number): string {
  return value.replace(/\D/g, '').slice(0, max);
}

function emptyAddress() {
  return {
    flatPlotNo: '',
    buildingName: '',
    landmark: '',
    state: '',
    city: '',
    pincode: '',
    businessName: '',
    address: '',
  };
}

function emptySuggestedForm(): PhysicalExtractSuggestedForm {
  return {
    physicalVerificationType: 'PD',
    verificationSubCategory: '',
    fiType: '',
    requestNumber: '',
    product: '',
    applicant: {
      customerName: '',
      primaryMobile: '',
      secondaryMobile: '',
      email: '',
      secondaryEmail: '',
      hasResidentialAddress: true,
      hasOfficeAddress: false,
      residential: emptyAddress(),
      office: emptyAddress(),
    },
    hasCoApplicant: false,
    completeRemarks: [],
    documentTypeVerifications: [],
    priority: 'MEDIUM',
  };
}

/** Flatten nested OCR objects one level for key lookup. */
function flattenExtracted(extracted: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...extracted };
  for (const [key, value] of Object.entries(extracted)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      for (const [nk, nv] of Object.entries(nested)) {
        if (!(nk in out)) out[nk] = nv;
        const prefixed = `${key}.${nk}`;
        if (!(prefixed in out)) out[prefixed] = nv;
      }
    }
  }
  return out;
}

function mergeAddress(
  base: ReturnType<typeof emptyAddress>,
  raw: unknown,
): ReturnType<typeof emptyAddress> {
  const r = asRecord(raw);
  return {
    flatPlotNo: pickString(r, ['flatPlotNo', 'houseNo', 'doorNo']) || base.flatPlotNo,
    buildingName:
      pickString(r, ['buildingName', 'society', 'apartment']) || base.buildingName,
    landmark: pickString(r, ['landmark']) || base.landmark,
    state: pickString(r, ['state']) || base.state,
    city: pickString(r, ['city', 'district']) || base.city,
    pincode: digits(pickString(r, ['pincode', 'pinCode', 'pin', 'postalCode']), 6) || base.pincode,
    businessName:
      pickString(r, ['businessName', 'officeName', 'companyName']) || base.businessName,
    address:
      pickString(r, ['address', 'fullAddress', 'residentialAddress']) || base.address,
  };
}

function mergeApplicant(
  base: PhysicalExtractSuggestedForm['applicant'],
  raw: unknown,
): PhysicalExtractSuggestedForm['applicant'] {
  const r = asRecord(raw);
  const residential = mergeAddress(base.residential, r.residential ?? r);
  const office = mergeAddress(base.office, r.office);
  const residentialFilled = Boolean(
    residential.flatPlotNo ||
      residential.buildingName ||
      residential.address ||
      residential.city ||
      residential.state ||
      residential.pincode,
  );
  const officeFilled = Boolean(
    office.businessName ||
      office.address ||
      office.flatPlotNo ||
      office.city ||
      office.state ||
      office.pincode,
  );
  const hasOffice =
    (typeof r.hasOfficeAddress === 'boolean' ? r.hasOfficeAddress : false) ||
    officeFilled;
  const hasResidential =
    (typeof r.hasResidentialAddress === 'boolean'
      ? r.hasResidentialAddress
      : base.hasResidentialAddress) || residentialFilled;
  return {
    customerName:
      pickString(r, [
        'customerName',
        'applicantName',
        'name',
        'fullName',
        'borrowerName',
      ]) || base.customerName,
    primaryMobile:
      digits(
        pickString(r, [
          'primaryMobile',
          'mobile',
          'mobileNumber',
          'phone',
          'contactNumber',
        ]),
        10,
      ) || base.primaryMobile,
    secondaryMobile:
      digits(
        pickString(r, ['secondaryMobile', 'alternateNumber', 'alternateMobile']),
        10,
      ) || base.secondaryMobile,
    email: pickString(r, ['email', 'emailId', 'emailAddress']) || base.email,
    secondaryEmail: pickString(r, ['secondaryEmail']) || base.secondaryEmail,
    hasResidentialAddress: hasResidential,
    hasOfficeAddress: hasOffice,
    residential,
    office: hasOffice ? office : emptyAddress(),
  };
}

export function mapOcrToPhysicalForm(
  ocrPayload: Record<string, unknown> | null | undefined,
  options?: { fileName?: string; documentType?: string },
): PhysicalExtractSuggestedForm {
  const root = asRecord(ocrPayload);
  const form = emptySuggestedForm();

  // Prefer dedicated physical-form OCR shape when present.
  const suggested = asRecord(root.suggestedForm);
  if (Object.keys(suggested).length) {
    form.physicalVerificationType =
      pickString(suggested, ['physicalVerificationType']) || form.physicalVerificationType;
    form.verificationSubCategory = pickString(suggested, ['verificationSubCategory']);
    form.fiType = pickString(suggested, ['fiType']);
    form.requestNumber = pickString(suggested, [
      'requestNumber',
      'agreementNumber',
      'loanAccountNumber',
      'applicationNumber',
    ]);
    form.product = pickString(suggested, ['product', 'loanProduct', 'loanType', 'scheme']);
    form.applicant = mergeApplicant(form.applicant, suggested.applicant ?? suggested);
    form.hasCoApplicant = Boolean(suggested.hasCoApplicant);
    if (suggested.coApplicant && typeof suggested.coApplicant === 'object') {
      form.coApplicant = mergeApplicant(emptySuggestedForm().applicant, suggested.coApplicant);
      form.hasCoApplicant = true;
    }
    const prio = pickString(suggested, ['priority']).toUpperCase();
    if (prio === 'HIGH' || prio === 'LOW' || prio === 'MEDIUM') {
      form.priority = prio;
    }
    if (Array.isArray(suggested.completeRemarks)) {
      form.completeRemarks = suggested.completeRemarks
        .map((item) => {
          const r = asRecord(item);
          return {
            title: pickString(r, ['title']) || 'OCR note',
            remark: pickString(r, ['remark', 'notes']),
          };
        })
        .filter((x) => x.remark);
    }
    if (Array.isArray(suggested.documentTypeVerifications)) {
      form.documentTypeVerifications = suggested.documentTypeVerifications
        .map((item) => {
          const r = asRecord(item);
          return {
            documentType: pickString(r, ['documentType']) || 'Other',
            documentPrimaryKey: pickString(r, ['documentPrimaryKey']),
            remark: pickString(r, ['remark']),
            fileName: pickString(r, ['fileName']),
            fileUrl: pickString(r, ['fileUrl']),
          };
        })
        .filter((x) => x.fileName || x.documentType);
    }
  } else {
    const extracted = flattenExtracted(
      asRecord(root.extractedData ?? root.data ?? root),
    );

    form.requestNumber = pickString(extracted, [
      'requestNumber',
      'agreementNumber',
      'loanAccountNumber',
      'applicationNumber',
      'loanApplicationNo',
      'accountNumber',
      'referenceNumber',
    ]);
    form.product = pickString(extracted, [
      'product',
      'loanProduct',
      'loanType',
      'productType',
      'scheme',
    ]);
    form.applicant = mergeApplicant(form.applicant, extracted);

    const remarkBits = [
      pickString(extracted, ['remarks', 'remark', 'notes']),
      pickString(root, ['message']),
    ].filter(Boolean);
    if (remarkBits.length) {
      form.completeRemarks = [{ title: 'OCR note', remark: remarkBits.join(' · ') }];
    }
  }

  const docType =
    options?.documentType?.trim() ||
    pickString(root, ['documentType']) ||
    pickString(asRecord(root.suggestedForm), ['documentType']) ||
    'Other';
  if (options?.fileName && !form.documentTypeVerifications.length) {
    form.documentTypeVerifications = [
      {
        documentType: docType,
        documentPrimaryKey: form.requestNumber || form.applicant.primaryMobile || '',
        remark: 'Auto-imported from uploaded document',
        fileName: options.fileName,
        fileUrl: '',
      },
    ];
  } else if (options?.fileName) {
    form.documentTypeVerifications = form.documentTypeVerifications.map((row) => ({
      ...row,
      fileName: row.fileName || options.fileName!,
      documentType: row.documentType || docType,
      documentPrimaryKey:
        row.documentPrimaryKey ||
        form.requestNumber ||
        form.applicant.primaryMobile ||
        '',
    }));
  }

  return form;
}
