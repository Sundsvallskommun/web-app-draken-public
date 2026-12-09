import { ContractData, StakeholderWithPersonnumber } from '@casedata/interfaces/contract-data';
import {
  Address,
  AddressType,
  AttachmentCategory,
  AttachmentMetadata,
  Contract,
  ContractType,
  ExtraParameterGroup,
  Fees,
  IntervalType,
  InvoicedIn,
  LeaseType,
  PageContract,
  Party,
  StakeholderRole as ContractStakeholderRole,
  StakeholderType as ContractStakeholderType,
  Status,
  TimeUnit,
} from '@casedata/interfaces/contracts';
import { IErrand } from '@casedata/interfaces/errand';
import { Role } from '@casedata/interfaces/role';
import { CasedataOwnerOrContact, StakeholderType } from '@casedata/interfaces/stakeholder';
import { ExtraParameter } from '@common/data-contracts/case-data/data-contracts';
import { EstateInfoSearch } from '@common/interfaces/estate-details';
import { ApiResponse, apiService } from '@common/services/api-service';
import { getSingleFacilityByDesignation } from '@common/services/facilities-service';
import { UploadFile } from '@sk-web-gui/react';
import { AxiosResponse } from 'axios';
import { CBillingRecord, CBillingRecordStatusEnum } from 'src/data-contracts/backend/data-contracts';

import { MAX_FILE_SIZE_MB, withRetries } from './casedata-attachment-service';
import { saveExtraParameters } from './casedata-extra-parameters-service';

export const contractTypes = [
  { label: 'Arrende', key: ContractType.LEASE_AGREEMENT },
  { label: 'Köpeavtal', key: ContractType.PURCHASE_AGREEMENT },
  { label: 'Upplåtelse av allmän plats', key: ContractType.LAND_LEASE_PUBLIC },
  { label: 'Korttidsarrende', key: ContractType.SHORT_TERM_LEASE_AGREEMENT },
  { label: 'Tomträtt', key: ContractType.LEASEHOLD },
  { label: 'Hyresobjekt', key: ContractType.OBJECT_LEASE },
  { label: 'Skötselavtal', key: ContractType.MAINTENANCE_AGREEMENT },
];

export const leaseTypes = [
  { label: 'Anläggningsarrende', key: LeaseType.SITE_LEASE_COMMERCIAL },
  { label: 'Bostadsarrende', key: LeaseType.LAND_LEASE_RESIDENTIAL },
  { label: 'Jaktarrende', key: LeaseType.USUFRUCT_HUNTING },
  { label: 'Jordbruksarrende', key: LeaseType.USUFRUCT_FARMING },
  { label: 'Lägenhetsarrende', key: LeaseType.LAND_LEASE_MISC },
  { label: 'Nyttjanderättsavtal', key: LeaseType.USUFRUCT_MISC },
  { label: 'Markupplåtelseavtal', key: LeaseType.LAND_LEASE_LICENSE },
  { label: 'Av kommunen arrenderad mark', key: LeaseType.LAND_LEASE_MUNICIPALITY },
  { label: 'Arrende', key: LeaseType.OTHER_FEE }, // Ska inte kunna finnas för nya avtal
];

const feeDescriptionByLeaseType: Partial<Record<LeaseType, string>> = {
  [LeaseType.SITE_LEASE_COMMERCIAL]: 'Avgift, anläggningsarrende',
  [LeaseType.LAND_LEASE_RESIDENTIAL]: 'Avgift, bostadsarrende',
  [LeaseType.LAND_LEASE_MISC]: 'Avgift, lägenhetsarrende',
  [LeaseType.USUFRUCT_HUNTING]: 'Avgift, jaktarrende',
  [LeaseType.USUFRUCT_FARMING]: 'Avgift, jordbruksarrende',
  [LeaseType.USUFRUCT_MISC]: 'Avgift, nyttjanderätt',
  [LeaseType.LAND_LEASE_LICENSE]: 'Avgift, markupplåtelse',
  [LeaseType.OTHER_FEE]: 'Övrig avgift',
};

const feeDescriptionByContractType: Partial<Record<ContractType, string>> = {
  [ContractType.LAND_LEASE_PUBLIC]: 'Avgift, allmän platsupplåtelse',
  [ContractType.OBJECT_LEASE]: 'Avgift, hyra',
  [ContractType.LEASEHOLD]: 'Avgift, tomträttsavgäld',
};

const getFeeDescription = (type: ContractType, leaseType?: LeaseType): string => {
  if (type === ContractType.LEASE_AGREEMENT && leaseType) {
    return feeDescriptionByLeaseType[leaseType] ?? 'Övrig avgift';
  }
  return feeDescriptionByContractType[type] ?? 'Övrig avgift';
};

// Extra avitexter for recurring invoicing are stored in the InvoiceInfo extraParameter group,
// keyed detailedDescriptionNN (two-digit sequence: 01, 02, ...). Max 51 chars per value.
export const MAX_DETAILED_DESCRIPTION_LENGTH = 51;
const DETAILED_DESCRIPTION_KEY = /^detailedDescription\d{2}$/;

export const isDetailedDescriptionKey = (key: string): boolean => DETAILED_DESCRIPTION_KEY.test(key);

export const getDetailedDescriptionEntries = (parameters?: Record<string, string>): { key: string; value: string }[] =>
  Object.keys(parameters ?? {})
    .filter(isDetailedDescriptionKey)
    .sort((left, right) => left.localeCompare(right))
    .map((key) => ({ key, value: parameters?.[key] ?? '' }));

const getDetailedDescriptions = (parameters?: Record<string, string>): string[] =>
  getDetailedDescriptionEntries(parameters).map(({ value }) => value);

export const toDetailedDescriptionParameters = (values: string[]): Record<string, string> =>
  Object.fromEntries(values.map((value, i) => [`detailedDescription${String(i + 1).padStart(2, '0')}`, value]));

// Drops empty rows and renumbers the remaining ones so the API always receives a contiguous
// detailedDescription01..NN sequence capped at the max length.
const sanitizeInvoiceInfoParameters = (groups?: ExtraParameterGroup[]): ExtraParameterGroup[] | undefined =>
  groups?.map((group) => {
    if (group.name !== 'InvoiceInfo') {
      return group;
    }
    const otherParameters = Object.fromEntries(
      Object.entries(group.parameters ?? {}).filter(([key]) => !isDetailedDescriptionKey(key))
    );
    const descriptions = getDetailedDescriptions(group.parameters)
      .filter((value) => value?.trim())
      .map((value) => value.slice(0, MAX_DETAILED_DESCRIPTION_LENGTH));
    return { ...group, parameters: { ...otherParameters, ...toDetailedDescriptionParameters(descriptions) } };
  });

export const isLeaseAgreement = (contractType: ContractType) =>
  [
    ContractType.LEASE_AGREEMENT,
    ContractType.LAND_LEASE_PUBLIC,
    ContractType.SHORT_TERM_LEASE_AGREEMENT,
    ContractType.LEASEHOLD,
    ContractType.OBJECT_LEASE,
    ContractType.MAINTENANCE_AGREEMENT,
  ].includes(contractType);

export const hasRecurringFee = (contractType: ContractType, leaseType?: LeaseType) =>
  [
    ContractType.LAND_LEASE_PUBLIC,
    ContractType.OBJECT_LEASE,
    ContractType.LEASEHOLD,
    ContractType.LEASE_AGREEMENT,
  ].includes(contractType) ||
  (contractType === ContractType.LEASE_AGREEMENT &&
    !!leaseType &&
    [
      LeaseType.SITE_LEASE_COMMERCIAL,
      LeaseType.LAND_LEASE_RESIDENTIAL,
      LeaseType.LAND_LEASE_MISC,
      LeaseType.USUFRUCT_HUNTING,
      LeaseType.USUFRUCT_FARMING,
      LeaseType.USUFRUCT_MISC,
      LeaseType.LAND_LEASE_LICENSE,
      LeaseType.OTHER_FEE,
    ].includes(leaseType));

/** Months a yearly invoice can be created in (invoicing.yearlyBillingMonth). December is the default. */
export const YEARLY_BILLING_MONTHS = [
  { month: 12, label: 'December' },
  { month: 6, label: 'Juni' },
] as const;
const DEFAULT_YEARLY_BILLING_MONTH = 12;

export const defaultKopeavtal: ContractData = {
  status: Status.DRAFT,
  type: ContractType.PURCHASE_AGREEMENT,
  contractId: '',
  propertyDesignations: [],
  stakeholders: [],
  generateInvoice: 'false',
  indexAdjusted: 'true',
};

export const defaultLagenhetsarrende: ContractData = {
  attachmentMetaData: [],
  contractId: '',
  externalReferenceId: '',
  type: ContractType.LEASE_AGREEMENT,
  leaseType: LeaseType.LAND_LEASE_MISC,
  status: Status.DRAFT,
  propertyDesignations: [],
  stakeholders: [],
  invoicing: {
    invoicedIn: InvoicedIn.ADVANCE,
    invoiceInterval: IntervalType.YEARLY,
    billingEnabled: true,
    yearlyBillingMonth: DEFAULT_YEARLY_BILLING_MONTH,
  },
  notice: {
    terms: [
      {
        party: Party.ALL,
        periodOfNotice: 3,
        unit: TimeUnit.MONTHS,
      },
    ],
  },
  // "Automatisk förlängning av avtalet" starts out unanswered ("Ej definierat"): autoExtend is only
  // set once the handläggare picks Ja or Nej.
  extension: {
    unit: TimeUnit.DAYS,
  },
  extraParameters: [
    {
      name: 'errandId',
      parameters: {
        errandId: '',
      },
    },
    {
      name: 'InvoiceInfo',
      parameters: {
        markup: '',
      },
    },
  ],
  generateInvoice: 'true',
  indexAdjusted: 'true',
};

export const saveContract: (contract: ContractData) => Promise<Contract> = (contract) => {
  try {
    let apiCall: Promise<AxiosResponse<ApiResponse<Contract>>>;
    const apiContract: Contract =
      contract.type === ContractType.PURCHASE_AGREEMENT
        ? kopeavtalToContract(contract)
        : lagenhetsArrendeToContract(contract);

    if (contract.contractId) {
      const url = `contracts/${contract.contractId}`;
      apiCall = apiService.put<ApiResponse<Contract>, Contract>(url, apiContract);
    } else {
      const url = `contracts`;
      apiCall = apiService.post<ApiResponse<Contract>, Contract>(url, apiContract);
    }
    return apiCall
      .then((res) => {
        return res.data.data;
      })
      .catch((e) => {
        console.error('Something went wrong when adding/editing contract: ', contract);
        throw e;
      });
  } catch (error) {
    return Promise.reject('Saving contracts is currently disabled');
  }
};

const fetchContract: (contractId: string) => Promise<ApiResponse<Contract>> = (contractId) => {
  if (!contractId) {
    console.error('No contract id found, cannot fetch. Returning.');
  }
  const url = `contracts/${contractId}`;
  return apiService
    .get<ApiResponse<Contract>>(url)
    .then((res) => res.data)
    .catch((e) => {
      throw e;
    });
};

export interface ContractFilterParams {
  page?: number;
  size?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  query?: string;
  status?: string;
  contractType?: string;
  leaseType?: string;
  startDate?: string;
  endDate?: string;
}

export const fetchContracts: (params?: ContractFilterParams) => Promise<PageContract> = (params = {}) => {
  const { page = 0, size = 12, sortBy, sortOrder, query, status, contractType, leaseType, startDate, endDate } = params;

  let url = `contracts?page=${page}&size=${size}`;

  if (sortBy) {
    url += `&sortBy=${sortBy}&sortOrder=${sortOrder || 'desc'}`;
  }
  if (query) {
    url += `&query=${encodeURIComponent(query)}`;
  }
  if (status) {
    url += `&status=${status}`;
  }
  if (contractType) {
    url += `&contractType=${contractType}`;
  }
  if (leaseType) {
    url += `&leaseType=${leaseType}`;
  }
  if (startDate) {
    url += `&startDate=${startDate}`;
  }
  if (endDate) {
    url += `&endDate=${endDate}`;
  }

  return apiService
    .get<PageContract>(url)
    .then((res) => res.data)
    .catch((e) => {
      console.error('Something went wrong when fetching contracts');
      throw e;
    });
};

export const saveContractToErrand = (municipalityId: string, contractId: string, errand: IErrand) => {
  const data: ExtraParameter[] = [
    {
      key: 'contractId',
      values: [contractId],
    },
  ];
  return saveExtraParameters(municipalityId, data, errand);
};

export const getErrandContract: (errand: IErrand) => Promise<ContractData> = (errand) => {
  if (!errand) {
    return Promise.reject('No errand found, cannot fetch contract. Returning.');
  }
  const contractId = errand.extraParameters?.find((p) => p.key === 'contractId')?.values?.[0];
  if (!contractId) {
    return Promise.reject('No contract id found on errand, cannot fetch contract. Returning.');
  }
  return fetchContract(contractId)
    .then((res) => {
      if (res.data.type === ContractType.PURCHASE_AGREEMENT) {
        return contractToKopeavtal(res.data as Contract);
      } else if (isLeaseAgreement(res.data.type)) {
        return contractToLagenhetsArrende(res.data as Contract);
      } else {
        console.error('Unknown contract type: ', res.data.type);
        throw new Error('Unknown contract type');
      }
    })
    .catch((e) => {
      throw e;
    });
};

export const prettyContractRoles: { [key: string]: string } = {
  BUYER: 'Köpare',
  SELLER: 'Säljare',
  GRANTOR: 'Upplåtare',
  LEASEHOLDER: 'Arrendator',
  LESSOR: 'Upplåtare',
  LESSEE: 'Arrendator',
  CONTACT_PERSON: 'Kontaktperson',
  PRIMARY_BILLING_PARTY: 'Fakturamottagare',
};

// A party is an invoice recipient ("fakturamottagare") if it carries the PRIMARY_BILLING_PARTY role.
const isBillingParty = (stakeholder: { roles?: ContractStakeholderRole[] }): boolean =>
  (stakeholder.roles ?? []).includes(ContractStakeholderRole.PRIMARY_BILLING_PARTY);

// A party is *exclusively* an invoice recipient when PRIMARY_BILLING_PARTY is its only role.
// Only such parties are hidden from the party listing in the contract overview ("avtalsöversikt");
// a party that is also e.g. a leaseholder is kept so it still shows up on its contract row.
export const isOnlyBillingParty = (stakeholder: { roles?: ContractStakeholderRole[] }): boolean =>
  isBillingParty(stakeholder) &&
  (stakeholder.roles ?? []).every((role) => role === ContractStakeholderRole.PRIMARY_BILLING_PARTY);

const toContractStakeholderRole = (role: Role): ContractStakeholderRole => {
  switch (role) {
    case Role.BUYER:
      return ContractStakeholderRole.BUYER;
    case Role.SELLER:
      return ContractStakeholderRole.SELLER;
    case Role.LEASEHOLDER:
      return ContractStakeholderRole.LESSEE;
    case Role.GRANTOR:
      return ContractStakeholderRole.LESSOR;
    case Role.PROPERTY_OWNER:
      return ContractStakeholderRole.LESSOR;
    case Role.APPLICANT:
    default:
      return ContractStakeholderRole.CONTACT_PERSON; // Default role
  }
};

const toContractStakeholderType = (type: StakeholderType): ContractStakeholderType => {
  return type as ContractStakeholderType;
};

const kopeavtalToContract = (data: ContractData): Contract => {
  // Strip personalNumber and stakeholderId from stakeholders before sending to API
  const stakeholders = ((data.stakeholders ?? []) as StakeholderWithPersonnumber[]).map(
    ({ personalNumber, stakeholderId, ...rest }) => rest
  );

  return {
    startDate: data.startDate,
    propertyDesignations: data.propertyDesignations,
    contractId: data.contractId,
    type: ContractType.PURCHASE_AGREEMENT,
    leaseType: undefined,
    status: data.status,
    stakeholders,
    externalReferenceId: (data.externalReferenceId ?? '').toString(),
    extraParameters: data.extraParameters,
    additionalTerms: data.additionalTerms,
  };
};

export const contractToKopeavtal = (contract: Contract): ContractData => {
  return {
    ...defaultKopeavtal,
    ...contract,
    attachmentMetaData: contract.attachmentMetaData,
  };
};

const lagenhetsArrendeToContract = (data: ContractData): Contract => {
  // Fees are kept also when billing is turned off (invoicing.billingEnabled = false): the contract
  // still describes the fee, it is just not invoiced.
  const feeDescription = getFeeDescription(data.type, data.leaseType);
  const yearlyNumber = Number.parseFloat((data.fees?.yearly ?? 0).toString());
  // Index fields must be sent all-or-nothing (API rule fees.consistentIndexFields): only include
  // them when indexation is on AND both indexYear and indexNumber are populated (> 0). Sending
  // indexType/indexationRate alone (e.g. after fees was cleared on a type switch) is rejected.
  const indexComplete =
    data.indexAdjusted === 'true' && Number(data.fees?.indexYear) > 0 && Number(data.fees?.indexNumber) > 0;
  const fees: Fees = {
    yearly: yearlyNumber,
    monthly: 0,
    total: yearlyNumber,
    currency: 'SEK',
    // [0] = standardized fee description, [1] = optional supplementary avitext (appended below).
    additionalInformation: [feeDescription],
    ...(indexComplete && {
      indexYear: data.fees?.indexYear,
      indexNumber: data.fees?.indexNumber,
      indexationRate: data.fees?.indexationRate ?? 1,
      indexType: data.fees?.indexType ?? 'KPI 80',
    }),
  };

  // Strip personalNumber and stakeholderId from stakeholders before sending to API
  const stakeholders = ((data.stakeholders ?? []) as StakeholderWithPersonnumber[]).map(
    ({ personalNumber, stakeholderId, ...rest }) => rest
  );

  // Without an answer on "Automatisk förlängning av avtalet" ("Ej definierat") no extension is sent. The
  // contract API's PUT replaces the whole contract, so this also clears an earlier Ja/Nej (autoExtend null).
  const autoExtend = data.extension?.autoExtend;
  const extension =
    typeof autoExtend === 'boolean'
      ? {
          autoExtend,
          unit: data.extension?.unit,
          ...(autoExtend && { leaseExtension: data.extension?.leaseExtension }),
        }
      : undefined;

  return {
    extension,
    fees: fees,
    invoicing: toInvoicing(data),
    currentPeriod: data.currentPeriod,
    startDate: data.status === Status.ACTIVE ? data.startDate : data.currentPeriod?.startDate,
    endDate: data.endDate,
    notice: {
      terms: data.notice?.terms?.filter((t) => Boolean(t)),
      noticeDate: data.notice?.noticeDate !== '' ? data.notice?.noticeDate : undefined,
      noticeGivenBy:
        data.notice?.noticeGivenBy && [Party.LESSEE, Party.LESSOR].includes(data.notice?.noticeGivenBy)
          ? data.notice?.noticeGivenBy
          : undefined,
    },
    propertyDesignations: data.propertyDesignations,
    contractId: data.contractId,
    type: data.type,
    leaseType: toLeaseType(data.type, data.leaseType),
    status: data.status,
    externalReferenceId: (data.externalReferenceId ?? '').toString(),
    stakeholders,
    extraParameters: sanitizeInvoiceInfoParameters(data.extraParameters),
    additionalTerms: data.additionalTerms,
  };
};

/**
 * Only an Arrende (LEASE_AGREEMENT) has a subtype. Every other contract type, e.g. Korttidsarrende
 * (SHORT_TERM_LEASE_AGREEMENT), must be saved without a leaseType, also when the form still holds one
 * from a type the contract was first set up as.
 */
const toLeaseType = (type: ContractType, leaseType?: LeaseType): LeaseType | undefined =>
  type === ContractType.LEASE_AGREEMENT ? leaseType : undefined;

/**
 * The invoicing sent to the contract API: "Ska detta avtal generera en faktura?" maps to billingEnabled,
 * and yearlyBillingMonth (mandatory for YEARLY) is only sent for yearly invoicing. A contract type without
 * a recurring fee ("Löpande avgift" is not shown for it) is never billed, so that a fee left over from a
 * type the contract was first set up as cannot be invoiced.
 */
const toInvoicing = (data: ContractData): NonNullable<Contract['invoicing']> => {
  const invoiceInterval = data.invoicing?.invoiceInterval ?? IntervalType.YEARLY;
  return {
    invoicedIn: data.invoicing?.invoicedIn ?? InvoicedIn.ADVANCE,
    invoiceInterval,
    billingEnabled: data.generateInvoice === 'true' && hasRecurringFee(data.type, data.leaseType),
    ...(invoiceInterval === IntervalType.YEARLY && {
      yearlyBillingMonth: data.invoicing?.yearlyBillingMonth ?? DEFAULT_YEARLY_BILLING_MONTH,
    }),
  };
};

export const contractToLagenhetsArrende = (contract: Contract): ContractData => {
  const feeDescription = getFeeDescription(contract.type, contract.leaseType);
  const hasIndexation = !!(
    contract.fees?.indexType ||
    contract.fees?.indexYear ||
    contract.fees?.indexNumber ||
    contract.fees?.indexationRate
  );
  const lagenhetsarrende: ContractData = {
    ...defaultLagenhetsarrende,
    ...contract,
    leaseType: toLeaseType(contract.type, contract.leaseType),
    // A contract without extension details has no answer on "Automatisk förlängning av avtalet": it is
    // shown as "Ej definierat", not as "Nej".
    extension: {
      ...defaultLagenhetsarrende.extension,
      ...contract.extension,
      autoExtend: contract.extension?.autoExtend ?? undefined,
    },
    attachmentMetaData: contract.attachmentMetaData,
    additionalTerms: contract.additionalTerms,
    indexAdjusted: hasIndexation ? 'true' : 'false',
    generateInvoice: contract.invoicing?.billingEnabled === false ? 'false' : 'true',
    // A contract without invoicing details keeps the defaults (yearly, in advance, billed). A yearly
    // contract without a billing month gets December; other intervals have no billing month.
    invoicing: contract.invoicing
      ? {
          ...contract.invoicing,
          ...(contract.invoicing.invoiceInterval === IntervalType.YEARLY && {
            yearlyBillingMonth: contract.invoicing.yearlyBillingMonth ?? DEFAULT_YEARLY_BILLING_MONTH,
          }),
        }
      : defaultLagenhetsarrende.invoicing,
    fees: {
      ...contract.fees,
      additionalInformation: [feeDescription],
    },
  };
  return lagenhetsarrende;
};

export const getContractStakeholderName: (c: StakeholderWithPersonnumber) => string = (c) =>
  c.type === 'ASSOCIATION' || c.type === 'MUNICIPALITY' || c.type === 'ORGANIZATION'
    ? c.organizationName ?? ''
    : `${c.firstName} ${c.lastName}`;

// A stakeholder can only be added as a contract party if it carries an identifier the contract can
// be keyed on: a party-register id (personId, set by the person/organization lookup) or an
// organization number. The contract API validates stakeholder partyId as a UUID, so manually
// entered stakeholders without either identifier cannot be saved on a contract.
export const canBeContractParty = (stakeholder: CasedataOwnerOrContact): boolean =>
  !!stakeholder.personId || !!stakeholder.organizationNumber;

// Convert errand stakeholder to contract stakeholder format (for adding new parties)
export const errandStakeholderToContractStakeholder = (
  stakeholder: CasedataOwnerOrContact,
  roles: ContractStakeholderRole[]
): StakeholderWithPersonnumber => {
  const phone = stakeholder.phoneNumbers?.[0] || '';
  const email = stakeholder.emails?.[0] || '';
  const address: Address = {
    type: AddressType.POSTAL_ADDRESS,
    streetAddress: stakeholder.street || '',
    postalCode: stakeholder.zip || '',
    town: stakeholder.city || '',
    country: '',
    attention: '',
    careOf: stakeholder.careof || '',
  };

  return {
    type:
      stakeholder.stakeholderType === 'ORGANIZATION'
        ? ContractStakeholderType.ORGANIZATION
        : ContractStakeholderType.PERSON,
    roles,
    firstName: stakeholder.firstName,
    lastName: stakeholder.lastName,
    organizationName: stakeholder.organizationName,
    organizationNumber: stakeholder.organizationNumber,
    ...(stakeholder.personId && { partyId: stakeholder.personId }),
    personalNumber: stakeholder.personalNumber,
    stakeholderId: String(stakeholder.id),
    address,
    phoneNumber: typeof phone === 'string' ? phone : phone?.value,
    emailAddress: typeof email === 'string' ? email : email?.value,
  };
};

export const fetchSignedContractAttachment: (
  municipalityId: string,
  contractId: string,
  attachmentId: number
) => Promise<string> = (municipalityId, contractId, attachmentId) => {
  if (!contractId) {
    return Promise.reject(new Error('MISSING_CONTRACT_ID'));
  }
  if (!attachmentId) {
    return Promise.reject(new Error('No attachment id found, cannot fetch.'));
  }
  // The BFF answers with the raw base64-encoded bytes as plain text, not a JSON envelope.
  const url = `contracts/${municipalityId}/${contractId}/attachments/${attachmentId}`;
  return apiService
    .get<string>(url)
    .then((res) => res.data)
    .catch((e) => {
      console.error('Something went wrong when fetching attachment: ', attachmentId);
      throw e;
    });
};

/**
 * The Contract API validates the mime-type as a bare `type/subtype` and rejects parameters, so a
 * browser-supplied `text/plain;charset=utf-8` has to be trimmed down. Browsers also report an
 * empty type for some files, Outlook messages in particular.
 */
const toContractMimeType = (file: File) => {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'msg') {
    return 'application/vnd.ms-outlook';
  }
  return file.type.split(';')[0].trim() || 'application/octet-stream';
};

export const saveSignedContractAttachment = (
  municipalityId: string,
  contractId: string,
  attachments: UploadFile[],
  note: string,
  // Authorises writes to a migrated contract, which carries no errandId of its own.
  errandId?: string,
  // Creating an attachment is not idempotent: a response lost after the server committed makes a
  // retry create a second copy. Nothing is deleted on success here, so retrying is the safer
  // default - see sendAttachments for the case where it is not.
  retries = 3
) => {
  // An unsaved contract has no id, which would build `contracts/{municipalityId}//attachments`.
  // Express does not match an empty path segment, so that 404s - and withRetries would send the
  // same doomed request four times. Reject before any of that happens.
  if (!contractId) {
    return Promise.reject(new Error('MISSING_CONTRACT_ID'));
  }

  // async so the guards below surface as a rejected promise rather than throwing synchronously
  // out of saveSignedContractAttachment, past the caller's .catch().
  const attachmentPromises = attachments.map(async (attachment) => {
    const fileItem = attachment.file;

    if (!fileItem) {
      throw new Error('FILE_MISSING');
    }

    if (fileItem.size / 1024 / 1024 > MAX_FILE_SIZE_MB) {
      throw new Error('MAX_SIZE');
    }

    // Field names have to match the BFF's @UploadedFiles('files') and its AttachmentMetadata body.
    const formData = new FormData();
    formData.append('files', fileItem, fileItem.name);
    formData.append('category', AttachmentCategory.CONTRACT);
    formData.append('filename', fileItem.name);
    formData.append('mimeType', toContractMimeType(fileItem));
    formData.append('note', note ?? '');
    if (errandId) {
      formData.append('errandId', errandId);
    }

    const postAttachment = () =>
      apiService
        .post<boolean, FormData>(`contracts/${municipalityId}/${contractId}/attachments`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
        .catch((e) => {
          console.error('Something went wrong when saving attachment');
          throw e;
        });

    return withRetries(retries, postAttachment);
  });

  return Promise.all(attachmentPromises).then(() => true);
};

export const deleteSignedContractAttachment = (
  municipalityId: string,
  contractId: string,
  attachmentId: number,
  errandId?: string
) => {
  if (!contractId) {
    return Promise.reject(new Error('MISSING_CONTRACT_ID'));
  }
  if (!attachmentId) {
    return Promise.reject(new Error('No attachment id found, cannot delete.'));
  }

  const query = errandId ? `?errandId=${encodeURIComponent(errandId)}` : '';
  return apiService
    .deleteRequest<boolean>(`contracts/${municipalityId}/${contractId}/attachments/${attachmentId}${query}`)
    .then((res) => {
      return res;
    })
    .catch((e) => {
      console.error('Something went wrong when removing attachment ', attachmentId);
      throw e;
    });
};

/**
 * Contract attachment content is fetched separately, so the metadata alone maps to an empty File.
 * The full filename has to stay on that File: FileUpload derives the row's extension from
 * `file.file.name` rather than from `meta.ending`.
 */
export function mapContractAttachmentMetadataToUploadFile<TExtraMeta extends object = object>(
  metadata: AttachmentMetadata
): UploadFile<TExtraMeta> {
  // Split on the last dot, the way FileUpload does, so `avtal.v2.pdf` keeps `pdf` as its ending.
  const lastDotIndex = metadata.filename.lastIndexOf('.');
  const name = lastDotIndex === -1 ? metadata.filename : metadata.filename.slice(0, lastDotIndex);
  const ending = lastDotIndex === -1 ? '' : metadata.filename.slice(lastDotIndex + 1);

  return {
    id: metadata.id?.toString() ?? crypto.randomUUID(),
    file: new File([], metadata.filename, { type: metadata.mimeType }),
    meta: {
      name,
      ending,
      category: metadata.category,
      note: metadata.note,
      mimeType: metadata.mimeType,
      version: '',
      created: metadata.created ?? '',
      updated: '',
      ...({} as TExtraMeta),
      isValidAttachment: !!metadata.hash,
    },
  };
}

export const getErrandPropertyInformation: (errand: IErrand) => Promise<{ name: string; district: string }[]> = async (
  errand: IErrand
) => {
  const designations = (errand.facilities ?? [])
    .filter((facility) => facility.address?.propertyDesignation)
    .map((facility) => facility.address!.propertyDesignation!);

  const infos = await Promise.allSettled(designations.map((d) => getSingleFacilityByDesignation(d)));

  return infos
    .filter((info): info is PromiseFulfilledResult<ApiResponse<EstateInfoSearch[]>> => info.status === 'fulfilled')
    .flatMap((info) => {
      const estates = info.value?.data || [];
      return estates.map((estate) => ({
        name: estate.designation || '',
        district: estate.districtname || '',
      }));
    });
};

// Contract Invoices

export interface ContractInvoice {
  id: string;
  status: CBillingRecordStatusEnum;
  invoiceDate?: string;
  dueDate?: string;
  amount?: number;
}

export interface ContractInvoicesResponse {
  invoices: ContractInvoice[];
  records: CBillingRecord[];
  totalCount: number;
  totalPages: number;
}

export const invoiceStatusLabels: Record<CBillingRecordStatusEnum, string> = {
  [CBillingRecordStatusEnum.NEW]: 'Ny',
  [CBillingRecordStatusEnum.APPROVED]: 'Godkänd',
  [CBillingRecordStatusEnum.INVOICED]: 'Fakturerad',
  [CBillingRecordStatusEnum.REJECTED]: 'Avslagen',
};

export const invoiceStatusColors: Record<CBillingRecordStatusEnum, 'tertiary' | 'vattjom' | 'gronsta' | 'error'> = {
  [CBillingRecordStatusEnum.NEW]: 'tertiary',
  [CBillingRecordStatusEnum.APPROVED]: 'vattjom',
  [CBillingRecordStatusEnum.INVOICED]: 'gronsta',
  [CBillingRecordStatusEnum.REJECTED]: 'error',
};

export const fetchContractInvoices: (
  municipalityId: string,
  contractId: string,
  page?: number,
  size?: number
) => Promise<ContractInvoicesResponse> = async (municipalityId, contractId, page = 0, size = 10) => {
  if (!municipalityId || !contractId) {
    console.error('Missing municipalityId or contractId for fetching contract invoices');
    return { invoices: [], records: [], totalCount: 0, totalPages: 0 };
  }

  const url = `billing/${municipalityId}/contracts/${contractId}/invoices?page=${page}&size=${size}`;

  return apiService
    .get<{
      content?: CBillingRecord[];
      totalElements?: number;
      totalPages?: number;
    }>(url)
    .then((res) => {
      const content = res.data?.content || [];
      const invoices: ContractInvoice[] = content.map((record) => {
        const inv: ContractInvoice = {
          id: record.id || '',
          status: record.status,
          invoiceDate: record.invoice?.date || record.transferDate,
          dueDate: record.invoice?.dueDate,
          amount: record.invoice?.totalAmount,
        };
        return inv;
      });

      return {
        invoices,
        records: content,
        totalCount: res.data?.totalElements || 0,
        totalPages: res.data?.totalPages || 0,
      };
    })
    .catch((e) => {
      console.error('Something went wrong when fetching contract invoices:', e);
      return { invoices: [], records: [], totalCount: 0, totalPages: 0 };
    });
};
