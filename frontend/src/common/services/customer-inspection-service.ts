import { getLatestRjsfSchema } from '@common/components/json/utils/schema-utils';
import type { Label } from '@common/data-contracts/supportmanagement/data-contracts';
import type { Asset } from '@common/interfaces/asset';
import { linkSupportErrands } from '@common/services/relations-service';
import { schemaNameForErrand } from '@supportmanagement/services/support-errand-schema-service';
import {
  EXTERNAL_CASE_REGISTRATION_NUMBER_DISPLAY_NAME,
  EXTERNAL_CASE_REGISTRATION_NUMBER_KEY,
  getErrandParameterValue,
  getSupportErrandById,
  initiateSupportErrand,
  PREMISES_MUNICIPALITY_DISPLAY_NAME,
  PREMISES_MUNICIPALITY_KEY,
  type SupportErrand,
  upsertErrandParameter,
} from '@supportmanagement/services/support-errand-service';
import type { SupportMetadata } from '@supportmanagement/services/support-metadata-service';
import { isPbi } from '@supportmanagement/services/support-pbi-service';
import type { CParameter, CSupportStakeholder } from 'src/data-contracts/backend/data-contracts';

import type { CustomerPlace, PartyAssetValue } from './customer-service';

export type InspectionKind = 'INTERNAL_INSPECTION' | 'EXTERNAL_INSPECTION';

// The metadata leaves the ROOT label out, as the type form does when it saves labels.
const INSPECTION_LABEL_PATHS = (kind: InspectionKind) => ['CATEGORYROOT/INSPECTION', `CATEGORYROOT/INSPECTION/${kind}`];

const assetValue = (asset: Asset) => (asset.jsonParameters?.[0]?.value ?? {}) as unknown as PartyAssetValue;

const validFromOf = (asset: Asset) => assetValue(asset).decision?.validFrom ?? asset.issued ?? '';

/** The permits in effect among the given ones, the one that took effect last first. */
export const permitsInEffect = (assets: Asset[]): Asset[] =>
  assets.filter((asset) => asset.status === 'ACTIVE').sort((a, b) => validFromOf(b).localeCompare(validFromOf(a)));

/** The permits a tillsyn of the place can be about. */
export const activePermits = (place: CustomerPlace): Asset[] => permitsInEffect(place.assets);

/** The permit a tillsyn starts from when the place leaves nothing to choose between. */
export const latestActiveAsset = (place: CustomerPlace): Asset | undefined => activePermits(place)[0];

/** What names a permit where one is shown or picked. */
export const permitName = (permit: Asset): string => permit.title ?? permit.type ?? '';

/** The permit a tillsyn is about: the one whose permit errand the tillsyn is linked to. */
export const permitOfInspection = (assets: Asset[], linkedErrandIds: string[]): Asset | undefined =>
  assets.find((asset) => !!asset.sourceErrandId && linkedErrandIds.includes(asset.sourceErrandId));

const allLabels = (labels: Label[] = []): Label[] => labels.flatMap((label) => [label, ...allLabels(label.labels)]);

const inspectionLabels = (metadata: SupportMetadata | undefined, kind: InspectionKind): Label[] => {
  const known = allLabels(metadata?.labels?.labelStructure);
  return INSPECTION_LABEL_PATHS(kind).map((path) => {
    const label = known.find((candidate) => candidate.resourcePath === path);
    if (!label) throw new Error(`No label ${path} in the metadata`);
    return { ...label, labels: undefined };
  });
};

/** A stakeholder as the BFF takes it on a new errand: no ids, versions or looked-up numbers. */
const stakeholderCopy = (stakeholder: CSupportStakeholder): CSupportStakeholder => ({
  externalId: stakeholder.externalId,
  externalIdType: stakeholder.externalIdType,
  role: stakeholder.role,
  organizationName: stakeholder.organizationName,
  firstName: stakeholder.firstName,
  lastName: stakeholder.lastName,
  address: stakeholder.address,
  careOf: stakeholder.careOf,
  zipCode: stakeholder.zipCode,
  city: stakeholder.city,
  country: stakeholder.country,
  contactChannels: stakeholder.contactChannels?.map(({ type, value }) => ({ type, value })),
  parameters: stakeholder.parameters?.map(({ key, displayName, group, values }) => ({
    key,
    displayName,
    group,
    values,
  })),
});

/**
 * Links a tillsyn errand to the permit errand behind the asset. False when the link was not made, which the
 * handler is told, since the errand stands without it but the decision document does not.
 */
export const linkInspectionToPermit = (
  municipalityId: string,
  inspectionErrandId: string,
  permit: Asset,
  namespace: string | undefined
): Promise<boolean> => {
  if (!permit.sourceErrandId) return Promise.resolve(false);

  return linkSupportErrands(
    municipalityId,
    inspectionErrandId,
    permit.sourceErrandId,
    permit.sourceErrandNamespace ?? namespace ?? ''
  )
    .then(() => true)
    .catch(() => false);
};

/**
 * What the tillsyn takes from the permit errand
 */
const inheritedParameters = (source: SupportErrand): CParameter[] => {
  const municipality = upsertErrandParameter(
    [],
    PREMISES_MUNICIPALITY_KEY,
    getErrandParameterValue(source.parameters, PREMISES_MUNICIPALITY_KEY),
    PREMISES_MUNICIPALITY_DISPLAY_NAME
  );
  return upsertErrandParameter(
    municipality,
    EXTERNAL_CASE_REGISTRATION_NUMBER_KEY,
    getErrandParameterValue(source.parameters, EXTERNAL_CASE_REGISTRATION_NUMBER_KEY),
    EXTERNAL_CASE_REGISTRATION_NUMBER_DISPLAY_NAME
  );
};

export const INSPECTION_ORIGIN_KEY = 'inspectionOrigin';
const INSPECTION_ORIGIN_DISPLAY_NAME = 'Ursprung';
const CUSTOMER_OVERVIEW_ORIGIN = 'CUSTOMER_OVERVIEW';

const markedAsCreatedFromCustomerOverview = (parameters: CParameter[]): CParameter[] =>
  upsertErrandParameter(parameters, INSPECTION_ORIGIN_KEY, CUSTOMER_OVERVIEW_ORIGIN, INSPECTION_ORIGIN_DISPLAY_NAME);

export const wasCreatedFromCustomerOverview = (errand: Pick<SupportErrand, 'parameters'> | undefined): boolean =>
  getErrandParameterValue(errand?.parameters, INSPECTION_ORIGIN_KEY) === CUSTOMER_OVERVIEW_ORIGIN;

export interface CreatedInspection {
  errandNumber: string;
  /** False when the errand was created but the link to the permit errand was not, which the handler is told. */
  linked: boolean;
}

/**
 * Creates a tillsyn errand for the place of the asset: the owner and the PBI persons of the permit errand, the place
 * in the errand type's form, the municipality the permit names, and a link to the permit errand.
 */
export const createInspectionErrand = async (
  municipalityId: string,
  metadata: SupportMetadata | undefined,
  asset: Asset,
  kind: InspectionKind
): Promise<CreatedInspection> => {
  const value = assetValue(asset);
  const sourceErrandId = asset.sourceErrandId;
  if (!sourceErrandId) throw new Error('The asset names no permit errand');
  const { errand: source, error } = await getSupportErrandById(sourceErrandId, municipalityId);
  if (error || !source) throw new Error(`The permit errand could not be read: ${error}`);

  const labels = inspectionLabels(metadata, kind);
  const schemaName = schemaNameForErrand({ labels, classification: undefined }, metadata?.namespace);
  if (!schemaName) throw new Error('No errand type schema for the tillsyn labels');

  const created = await initiateSupportErrand(municipalityId, {
    labels,
    parameters: markedAsCreatedFromCustomerOverview(inheritedParameters(source)),
    stakeholders: (source.stakeholders ?? [])
      .filter((stakeholder) => stakeholder.role === 'PRIMARY' || isPbi(stakeholder))
      .map(stakeholderCopy),
    jsonParameters: [
      {
        key: schemaName,
        schemaId: (await getLatestRjsfSchema(municipalityId, schemaName)).schemaId,
        value: value.premises ? { premises: value.premises } : { pointOfSale: value.pointOfSale },
      },
    ],
  });

  const linked = await linkInspectionToPermit(municipalityId, created.id, asset, metadata?.namespace);

  return { errandNumber: created.errandNumber, linked };
};
