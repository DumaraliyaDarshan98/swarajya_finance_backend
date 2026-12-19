import type {
  PhysicalAddressBlock,
  PhysicalAddressKind,
  PhysicalPartyAddress,
  PhysicalPartyDetails,
  PhysicalPartyRole,
} from '../interfaces/physical-verification.interface';

export function addressHasContent(block?: Partial<PhysicalAddressBlock> | null): boolean {
  if (!block) return false;
  return Boolean(
    block.flatPlotNo?.trim() ||
      block.buildingName?.trim() ||
      block.address?.trim() ||
      block.landmark?.trim() ||
      block.city?.trim() ||
      block.state?.trim() ||
      block.pincode?.trim() ||
      block.businessName?.trim(),
  );
}

const ROLE_PREFIX: Record<PhysicalPartyRole, string> = {
  APPLICANT: 'APP',
  CO_APPLICANT: 'CO',
};

/** Stable key for addresses migrated from the legacy residential / office fields. */
export function legacyAddressKey(role: PhysicalPartyRole, type: PhysicalAddressKind): string {
  return `${ROLE_PREFIX[role]}-${type === 'RESIDENTIAL' ? 'RES' : 'OFF'}-1`;
}

/**
 * Party addresses in display order. Older records without `addresses` are read from the
 * legacy `residential` / `office` blocks.
 */
export function partyAddresses(
  party: PhysicalPartyDetails | null | undefined,
  role: PhysicalPartyRole,
): PhysicalPartyAddress[] {
  if (!party) return [];
  if (Array.isArray(party.addresses)) {
    return party.addresses.filter((a) => a && (a.addressType === 'RESIDENTIAL' || a.addressType === 'OFFICE'));
  }
  const list: PhysicalPartyAddress[] = [];
  if (party.hasResidentialAddress || addressHasContent(party.residential)) {
    list.push({
      ...(party.residential ?? ({} as PhysicalAddressBlock)),
      key: legacyAddressKey(role, 'RESIDENTIAL'),
      addressType: 'RESIDENTIAL',
    });
  }
  if (party.hasOfficeAddress || addressHasContent(party.office)) {
    list.push({
      ...(party.office ?? ({} as PhysicalAddressBlock)),
      key: legacyAddressKey(role, 'OFFICE'),
      addressType: 'OFFICE',
    });
  }
  return list;
}

/** Number within its type, e.g. the 2nd office address → 2. */
export function addressOrdinal(list: PhysicalPartyAddress[], key: string): number {
  const target = list.find((a) => a.key === key);
  if (!target) return 1;
  return list.filter((a) => a.addressType === target.addressType).findIndex((a) => a.key === key) + 1;
}

export function roleLabel(role: PhysicalPartyRole): string {
  return role === 'APPLICANT' ? 'Applicant' : 'Co-applicant';
}

export function addressTypeLabel(type: PhysicalAddressKind): string {
  return type === 'RESIDENTIAL' ? 'Residential' : 'Office';
}

/** Map of address key → "Applicant · Residential 2" for every address in the case. */
export function buildAddressLabelMap(record: {
  applicant?: PhysicalPartyDetails | null;
  coApplicant?: PhysicalPartyDetails | null;
  hasCoApplicant?: boolean;
}): Map<string, string> {
  const map = new Map<string, string>();
  const add = (party: PhysicalPartyDetails | null | undefined, role: PhysicalPartyRole) => {
    const list = partyAddresses(party, role);
    for (const a of list) {
      map.set(a.key, `${roleLabel(role)} · ${addressTypeLabel(a.addressType)} ${addressOrdinal(list, a.key)}`);
    }
  };
  add(record.applicant, 'APPLICANT');
  if (record.hasCoApplicant) add(record.coApplicant, 'CO_APPLICANT');
  return map;
}

const norm = (v?: string | null) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Two addresses with the same type and key fields are visited once. */
export function addressDedupeKey(addr: PhysicalPartyAddress): string {
  return [
    addr.addressType,
    norm(addr.flatPlotNo),
    norm(addr.buildingName),
    norm(addr.landmark),
    norm(addr.pincode),
    norm(addr.city),
    addr.addressType === 'OFFICE' ? norm(addr.businessName) : '',
  ].join('|');
}

/**
 * Normalise a party's addresses and mirror the first residential / office into the legacy
 * fields, which reports, enrichment and search still read.
 */
export function syncLegacyAddressFields<T extends PhysicalPartyDetails>(
  party: T,
  role: PhysicalPartyRole,
  normalize: (b?: Partial<PhysicalAddressBlock> | null) => PhysicalAddressBlock,
): T {
  const seen = new Set<string>();
  const addresses = partyAddresses(party, role).map((a, i) => {
    let key = (a.key || '').trim() || `${ROLE_PREFIX[role]}-${i + 1}`;
    while (seen.has(key)) key = `${key}-${i}`;
    seen.add(key);
    const lat = Number(a.latitude);
    const lng = Number(a.longitude);
    const pinned =
      a.latitude != null && a.longitude != null && Number.isFinite(lat) && Number.isFinite(lng)
        ? { latitude: lat, longitude: lng }
        : {};
    return { ...normalize(a), key, addressType: a.addressType, ...pinned } as PhysicalPartyAddress;
  });
  const firstRes = addresses.find((a) => a.addressType === 'RESIDENTIAL');
  const firstOff = addresses.find((a) => a.addressType === 'OFFICE');
  const strip = (a?: PhysicalPartyAddress): PhysicalAddressBlock => {
    if (!a) return normalize(null);
    const { key: _k, addressType: _t, latitude: _lat, longitude: _lng, ...block } = a;
    return normalize(block);
  };
  return {
    ...party,
    addresses,
    hasResidentialAddress: !!firstRes,
    hasOfficeAddress: !!firstOff,
    residential: strip(firstRes),
    office: strip(firstOff),
  };
}
