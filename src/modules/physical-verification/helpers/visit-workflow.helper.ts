import type { PhysicalVerification } from '../entities/physical-verification.entity';
import type { PhysicalVerificationVisit } from '../entities/physical-verification-visit.entity';
import type {
  PhysicalAddressBlock,
  PhysicalPartyAddress,
  PhysicalPartyDetails,
  PhysicalPartyRole,
  PhysicalVerificationStatus,
  PhysicalVisitAddressSnapshot,
} from '../interfaces/physical-verification.interface';
import type { PhysicalVisitAddressType } from '../interfaces/physical-verification-visit.interface';
import {
  addressDedupeKey,
  addressHasContent,
  addressOrdinal,
  addressTypeLabel,
  partyAddresses,
  roleLabel,
} from './party-addresses.helper';

export type VisitSpec = {
  addressType: PhysicalVisitAddressType;
  addressSnapshot: PhysicalVisitAddressSnapshot;
};

/** Applicant and co-applicant addresses of the same type closer than this share one visit. */
export const ADDRESS_GROUPING_RADIUS_METERS = 500;

export type AddressCoord = { lat: number; lng: number; source: 'PINNED' | 'GEOCODED' };

function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Address keys whose location matters for proximity grouping: only types that both the
 * applicant and the co-applicant have can ever be merged.
 */
export function addressKeysNeedingGeo(record: PhysicalVerification): PhysicalPartyAddress[] {
  if (!record.hasCoApplicant) return [];
  const app = partyAddresses(record.applicant, 'APPLICANT').filter((a) => addressHasContent(a));
  const co = partyAddresses(record.coApplicant, 'CO_APPLICANT').filter((a) => addressHasContent(a));
  const types = new Set(app.map((a) => a.addressType).filter((t) => co.some((c) => c.addressType === t)));
  return [...app, ...co].filter((a) => types.has(a.addressType));
}

/**
 * One visit per unique address across applicant and co-applicant. Addresses with the same
 * type and fields (e.g. applicant and co-applicant at the same house) share one visit, and
 * the remarks / documents bound to any merged address travel with it.
 *
 * When `coords` are given, an applicant address and a co-applicant address of the same type
 * within ADDRESS_GROUPING_RADIUS_METERS are also combined into one visit. Each party keeps its
 * own address and coordinates on the visit, and a visit never holds two separate addresses of
 * the same person. Addresses without a precise location are never proximity-merged.
 */
export function buildVisitsFromParent(
  record: PhysicalVerification,
  coords?: Map<string, AddressCoord>,
): VisitSpec[] {
  const exact = buildExactVisits(record);
  return coords?.size ? mergeByProximity(exact, coords) : exact;
}

function buildExactVisits(record: PhysicalVerification): VisitSpec[] {
  const parties: { role: PhysicalPartyRole; party: PhysicalPartyDetails | null | undefined }[] = [
    { role: 'APPLICANT', party: record.applicant },
  ];
  if (record.hasCoApplicant) parties.push({ role: 'CO_APPLICANT', party: record.coApplicant });

  const remarks = record.completeRemarks ?? [];
  const documents = record.documentTypeVerifications ?? [];
  const byKey = new Map<string, VisitSpec>();

  for (const { role, party } of parties) {
    const list = partyAddresses(party, role).filter((a) => addressHasContent(a));
    for (const addr of list) {
      const dedupe = addressDedupeKey(addr);
      const { key, addressType, latitude: rawLat, longitude: rawLng, ...block } = addr;
      const pinLat = Number(rawLat);
      const pinLng = Number(rawLng);
      const hasPin =
        rawLat != null && rawLng != null && Number.isFinite(pinLat) && Number.isFinite(pinLng);
      let spec = byKey.get(dedupe);
      if (!spec) {
        spec = {
          addressType,
          addressSnapshot: {
            ...block,
            businessName: addressType === 'OFFICE' ? block.businessName ?? '' : block.businessName,
            addressKeys: [],
            parties: [],
            remarks: [],
            documents: [],
            groupedBy: null,
          },
        };
        byKey.set(dedupe, spec);
      } else {
        spec.addressSnapshot.groupedBy = 'EXACT';
      }
      // Map pin from the form is the most precise visit location (used for agent distance).
      if (hasPin && spec.addressSnapshot.latitude == null) {
        spec.addressSnapshot.latitude = pinLat;
        spec.addressSnapshot.longitude = pinLng;
        spec.addressSnapshot.geoSource = 'PINNED';
      }
      const snap = spec.addressSnapshot;
      snap.addressKeys!.push(key);
      snap.parties!.push({
        role,
        name: party?.customerName?.trim() || roleLabel(role),
        addressKey: key,
        label: `${roleLabel(role)} · ${addressTypeLabel(addressType)} ${addressOrdinal(list, key)}`,
        address: { ...block },
        ...(hasPin ? { latitude: pinLat, longitude: pinLng } : {}),
      });
      for (const r of remarks) {
        if (r?.addressKey === key && (r.title?.trim() || r.remark?.trim())) {
          snap.remarks!.push({ title: r.title?.trim() ?? '', remark: r.remark?.trim() ?? '' });
        }
      }
      for (const d of documents) {
        if (d?.addressKey === key) {
          snap.documents!.push({
            documentType: d.documentType ?? '',
            documentPrimaryKey: d.documentPrimaryKey ?? '',
            remark: d.remark ?? '',
            fileName: d.fileName ?? '',
            ...(d.fileUrl ? { fileUrl: d.fileUrl } : {}),
          });
        }
      }
    }
  }
  return [...byKey.values()];
}

function mergeByProximity(specs: VisitSpec[], coords: Map<string, AddressCoord>): VisitSpec[] {
  const located = specs.map((spec) => {
    const key = (spec.addressSnapshot.addressKeys ?? []).find((k) => coords.has(k));
    const coord = key ? coords.get(key)! : null;
    if (coord) {
      spec.addressSnapshot.latitude = coord.lat;
      spec.addressSnapshot.longitude = coord.lng;
      spec.addressSnapshot.geoSource = coord.source;
    }
    for (const p of spec.addressSnapshot.parties ?? []) {
      const c = coords.get(p.addressKey);
      if (c) {
        p.latitude = c.lat;
        p.longitude = c.lng;
      }
    }
    return { spec, coord };
  });

  const roles = (s: VisitSpec) => new Set((s.addressSnapshot.parties ?? []).map((p) => p.role));
  const pairs: { i: number; j: number; meters: number }[] = [];
  for (let i = 0; i < located.length; i++) {
    for (let j = i + 1; j < located.length; j++) {
      const a = located[i];
      const b = located[j];
      if (!a.coord || !b.coord || a.spec.addressType !== b.spec.addressType) continue;
      const ra = roles(a.spec);
      if ([...roles(b.spec)].some((r) => ra.has(r))) continue;
      const meters = metersBetween(a.coord, b.coord);
      if (meters <= ADDRESS_GROUPING_RADIUS_METERS) pairs.push({ i, j, meters });
    }
  }
  pairs.sort((x, y) => x.meters - y.meters);

  const mergedInto = new Map<number, number>();
  const used = new Set<number>();
  for (const { i, j, meters } of pairs) {
    if (used.has(i) || used.has(j)) continue;
    used.add(i);
    used.add(j);
    const iIsApplicant = roles(located[i].spec).has('APPLICANT');
    const [keep, drop] = iIsApplicant ? [i, j] : [j, i];
    const target = located[keep].spec.addressSnapshot;
    const source = located[drop].spec.addressSnapshot;
    target.addressKeys = [...(target.addressKeys ?? []), ...(source.addressKeys ?? [])];
    target.parties = [...(target.parties ?? []), ...(source.parties ?? [])];
    target.remarks = [...(target.remarks ?? []), ...(source.remarks ?? [])];
    target.documents = [...(target.documents ?? []), ...(source.documents ?? [])];
    target.groupedBy = 'PROXIMITY';
    target.groupedDistanceMeters = Math.round(meters);
    mergedInto.set(drop, keep);
  }
  return located.filter((_, idx) => !mergedInto.has(idx)).map((l) => l.spec);
}

/** Auto-assign only a field-only case that ends up with a single visit. */
export function isAutoAssignEligible(
  record: Pick<PhysicalVerification, 'verificationMode'>,
  visitCount: number,
): boolean {
  return record.verificationMode === 'FIELD' && visitCount === 1;
}

export function visitPartiesLabel(visit: PhysicalVerificationVisit): string {
  return (visit.addressSnapshot?.parties ?? []).map((p) => p.label).join(', ');
}

function addressLine(block?: PhysicalAddressBlock | null): string {
  const parts = [block?.flatPlotNo, block?.buildingName]
    .map((p) => p?.trim())
    .filter(Boolean) as string[];
  if (parts.length) return parts.join(', ');
  return block?.address?.trim() || '';
}

export function visitAddressLabel(visit: PhysicalVerificationVisit): string {
  const snap = visit.addressSnapshot;
  const parts = [
    addressLine(snap),
    snap?.landmark,
    snap?.city,
    snap?.state,
    snap?.pincode,
  ]
    .map((p) => p?.trim())
    .filter(Boolean);
  return parts.join(', ') || visit.addressType;
}

export function rollupParentStatus(
  visits: PhysicalVerificationVisit[],
): PhysicalVerificationStatus {
  if (!visits.length) {
    return 'IN_PROGRESS';
  }
  if (visits.every((v) => v.status === 'REPORT_GENERATED')) {
    return 'REPORT_GENERATED';
  }
  if (visits.every((v) => v.status === 'APPROVED')) {
    return 'APPROVED';
  }
  // Assignment comes first: no agent anywhere → Sampler Review, some → Partial Assign.
  const unassigned = visits.filter((v) => !v.assignedFieldAgentUserId).length;
  if (unassigned === visits.length) {
    return 'IN_PROGRESS';
  }
  if (unassigned > 0) {
    return 'PARTIAL_ASSIGNED';
  }
  if (visits.some((v) => v.status === 'REJECTED')) {
    return 'REJECTED';
  }
  if (visits.every((v) => ['AGENT_SUBMITTED', 'APPROVED'].includes(v.status))) {
    return 'AGENT_SUBMITTED';
  }
  if (visits.some((v) => v.status === 'AGENT_SUBMITTED')) {
    return 'AGENT_SUBMITTED';
  }
  if (visits.some((v) => v.status === 'AGENT_DRAFT')) {
    return 'AGENT_DRAFT';
  }

  if (visits.every((v) => ['IN_PROGRESS', 'AGENT_ASSIGNED'].includes(v.status))) {
    return 'ASSIGNED';
  }

  if (visits.some((v) => v.status === 'AGENT_ASSIGNED')) {
    return 'AGENT_ASSIGNED';
  }
  return 'IN_PROGRESS';
}

export function allVisitsApproved(visits: PhysicalVerificationVisit[]): boolean {
  return visits.length > 0 && visits.every((v) => v.status === 'APPROVED');
}

export function formatPartyAddress(
  party: PhysicalPartyDetails | null | undefined,
  addressType: PhysicalVisitAddressType,
): string {
  if (!party) return '';
  const block = addressType === 'RESIDENTIAL' ? party.residential : party.office;
  return [addressLine(block), block?.landmark, block?.city, block?.state, block?.pincode]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(', ');
}
