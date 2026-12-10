import {
  ErrandProcess,
  Label,
  Measure,
  Stakeholder as SupportStakeholder,
} from '@common/data-contracts/supportmanagement/data-contracts';
import { User } from '@common/interfaces/user';
import { apiService, Data } from '@common/services/api-service';
import { isKC, isLOK, isROB } from '@common/services/application-service';
import { sanitized } from '@common/services/sanitizer-service';
import { appConfig } from '@config/appconfig';
import { useSnackbar } from '@sk-web-gui/react';
import { useConfigStore, useSupportStore } from '@stores/index';
import { useUiSettingsStore } from '@stores/ui-settings-store';
import { ForwardFormProps } from '@supportmanagement/components/support-errand/sidebar/buttons/support-forward-errand-button.component';
import { ApiPagingData, RegisterSupportErrandFormModel } from '@supportmanagement/interfaces/errand';
import { All, Priority } from '@supportmanagement/interfaces/priority';
import { AxiosError } from 'axios';
import dayjs from 'dayjs';
import { useCallback, useEffect } from 'react';
import {
  CJsonParameter,
  CParameter,
  CSupportStakeholder,
  SupportErrandDto,
} from 'src/data-contracts/backend/data-contracts';
import { v4 as uuidv4 } from 'uuid';

import {
  getLegacyClassificationHeading,
  hasClassification,
  showsLegacyClassification,
} from './legacy-classification-service';
import { saveSupportAttachments, SupportAttachment } from './support-attachment-service';
import { CATEGORIZATION_CLASSIFICATIONS, getLabelDisplayName } from './support-label-service';
import { MessageRequest, sendMessage } from './support-message-service';
import { SupportMetadata } from './support-metadata-service';
import { saveSupportNote } from './support-note-service';
import { buildStakeholdersList, mapExternalIdTypeToStakeholderType } from './support-stakeholder-service';
import { ensureErrandSubscription } from './support-subscription-service';

export enum ExternalIdType {
  PRIVATE = 'PRIVATE',
  ENTERPRISE = 'ENTERPRISE',
  EMPLOYEE = 'EMPLOYEE',
  COMPANY = 'COMPANY',
}

export const isOrganizationExternalIdType = (type?: string): boolean =>
  type === ExternalIdType.COMPANY || type === ExternalIdType.ENTERPRISE;

// Keeping both enums for now, as the backend uses the uppercase version
// but existing stakeholders use the lowercase version
export enum ContactChannelType {
  Email = 'Email',
  EMAIL = 'EMAIL',
  Phone = 'Phone',
  PHONE = 'PHONE',
}

// Define an enum for the stakeholder types
export enum SupportStakeholderTypeEnum {
  PERSON = 'PERSON',
  ORGANIZATION = 'ORGANIZATION',
}

interface RequestInfo {
  contactMeans: string;
  email: string;
  phone: string;
  message: string;
  messageBodyPlaintext: string;
}

// Define a type based on the enum values
type SupportStakeholderType = keyof typeof SupportStakeholderTypeEnum;

export type ExternalTags = Array<{ key: string; value: string }>;

export interface ApiSupportErrand extends SupportErrandDto {
  id?: string;
  measures?: Measure[];
  process?: ErrandProcess;
  created?: string;
  modified?: string;
  touched?: string;
}

export interface SupportErrand extends ApiSupportErrand {
  caseId?: string;
  category: string;
  type: string;
  subType: string;
  customer: SupportStakeholderFormModel[];
  contacts: SupportStakeholderFormModel[];
}

interface PagedApiSupportErrands extends ApiPagingData {
  content: ApiSupportErrand[];
}

export interface SupportErrandsData extends Data {
  errands: SupportErrand[];
  isLoading?: boolean;
  page?: number;
  size?: number;
  totalPages?: number;
  totalElements?: number;
  labels: {
    label: string;
    screenReaderOnly: boolean;
    sortable: boolean;
    sticky?: boolean;
    shownForStatus: All | Status[];
  }[];
}

export enum Channels {
  PHONE = 'Telefon',
  CHAT = 'Chatt',
  EMAIL = 'E-post',
  IN_PERSON = 'Fysiskt möte',
  SOCIAL_MEDIA = 'Sociala medier',
  ESERVICE = 'E-tjänst',
  ESERVICE_INTERNAL = 'E-tjänst (intern)',
  WEB_UI = 'Draken webbgränssnitt',
  MIGRATION = 'Migrerat ärende',
}

// The channels a user can choose from when registering an errand.
// LOK is limited to phone, email and internal e-service.
const LOK_SELECTABLE_CHANNELS: (keyof typeof Channels)[] = ['PHONE', 'EMAIL', 'ESERVICE_INTERNAL'];

export const getSelectableChannels = (): [string, string][] => {
  const entries = Object.entries(Channels) as [string, string][];
  if (isLOK()) {
    return entries.filter(([key]) => LOK_SELECTABLE_CHANNELS.includes(key as keyof typeof Channels));
  }
  return entries;
};

export enum Status {
  NEW = 'NEW',
  ONGOING = 'ONGOING',
  PENDING = 'PENDING',
  SUSPENDED = 'SUSPENDED',
  ASSIGNED = 'ASSIGNED',
  SOLVED = 'SOLVED',
  AWAITING_INTERNAL_RESPONSE = 'AWAITING_INTERNAL_RESPONSE',
  UPSTART = 'UPSTART',
  PUBLISH_SELECTION = 'PUBLISH_SELECTION',
  INTERNAL_CONTROL_AND_INTERVIEWS = 'INTERNAL_CONTROL_AND_INTERVIEWS',
  REFERENCE_CHECK = 'REFERENCE_CHECK',
  REVIEW = 'REVIEW',
  SECURITY_CLEARENCE = 'SECURITY_CLEARENCE',
  FEEDBACK_CLOSURE = 'FEEDBACK_CLOSURE',
  SUBPACKAGE_HANDLED = 'SUBPACKAGE_HANDLED',
  REOPENED = 'REOPENED',
}

export const shouldShowResumeErrandButton = (status?: Status): boolean => {
  return (
    !!status && [Status.PENDING, Status.AWAITING_INTERNAL_RESPONSE, Status.SUSPENDED, Status.ASSIGNED].includes(status)
  );
};

enum AttestationStatusLabel {
  APPROVED = 'Godkänd',
  DENIED = 'Avslag',
  NONE = 'Attestera',
}

export const newStatuses = [Status.NEW];

export const ongoingStatuses = [Status.ONGOING, Status.PENDING, Status.AWAITING_INTERNAL_RESPONSE, Status.REOPENED];

export const ongoingStatusesROB = [
  ...ongoingStatuses,
  Status.UPSTART,
  Status.PUBLISH_SELECTION,
  Status.INTERNAL_CONTROL_AND_INTERVIEWS,
  Status.REFERENCE_CHECK,
  Status.REVIEW,
  Status.SECURITY_CLEARENCE,
  Status.FEEDBACK_CLOSURE,
  Status.SUBPACKAGE_HANDLED,
];

export const suspendedStatuses = [Status.SUSPENDED];
export const assignedStatuses = [Status.ASSIGNED];

export const closedStatuses = [Status.SOLVED];

export const getStatusLabel = (statuses: Status[]) => {
  if (statuses.length > 0) {
    if (statuses.some((s) => newStatuses.includes(s))) {
      return 'Nya ärenden';
    } else if (statuses.some((s) => (isROB() ? ongoingStatusesROB.includes(s) : ongoingStatuses.includes(s)))) {
      return 'Öppna ärenden';
    } else if (statuses.some((s) => suspendedStatuses.includes(s))) {
      return 'Parkerade ärenden';
    } else if (statuses.some((s) => assignedStatuses.includes(s))) {
      return 'Tilldelade ärenden';
    } else if (statuses.some((s) => closedStatuses.includes(s))) {
      return 'Avslutade ärenden';
    } else {
      return 'Ärenden';
    }
  }
};

export const findPriorityLabelForPriorityKey = (priorityLabel: string) =>
  Object.entries(Priority).find((e: [string, string]) => e[0] === priorityLabel)?.[1];

export const findAttestationStatusLabelForAttestationStatusKey = (attestationStatusLabel: string) =>
  Object.entries(AttestationStatusLabel).find((e: [string, string]) => e[0] === attestationStatusLabel)?.[1];

/** The errand's categorization labels in tree order, leaving out the ROOT label and any other label sets. */
export const getCategorizationLabels = (errand: SupportErrand): Label[] =>
  CATEGORIZATION_CLASSIFICATIONS.map((classification) =>
    errand.labels?.find((label) => label.classification === classification)
  ).filter((label): label is Label => !!label);

const MISSING_ERRAND_TYPE_TEXT = '(Ärendetyp saknas)';

export const NEW_ERRAND_HEADING = 'Registrera nytt ärende';

/** Heading under label categorization: the deepest label (type, else category, else department). */
export const getLabelCategorizationHeading = (errand: SupportErrand, metadata: SupportMetadata | undefined): string => {
  if (showsLegacyClassification(errand)) {
    return getLegacyClassificationHeading(errand, metadata);
  }
  const deepest = getCategorizationLabels(errand).at(-1);
  if (deepest) return getLabelDisplayName(deepest, metadata);
  return supportErrandIsEmpty(errand) ? NEW_ERRAND_HEADING : MISSING_ERRAND_TYPE_TEXT;
};

export const getLabelType = (errand: SupportErrand) => errand.labels?.find((label) => label.classification === 'TYPE');

const getLabelSubType = (errand: SupportErrand) => errand.labels?.find((label) => label.classification === 'SUBTYPE');

export const getMostSpecificLabelType = (errand: SupportErrand) => getLabelSubType(errand) ?? getLabelType(errand);

export const getLabelTypeFromName = (name: string, metadata: SupportMetadata): Label | undefined => {
  const allTypesFlattened = (metadata?.labels?.labelStructure?.flatMap((l) => l.labels ?? []) ?? []) as Label[];
  return allTypesFlattened.find((t) => t?.resourcePath === name);
};

export const getLabelSubTypeFromName = (name: string, metadata: SupportMetadata): Label | undefined => {
  const allTypesFlattened = (metadata?.labels?.labelStructure?.flatMap((l) => l.labels ?? []) ?? []) as Label[];
  const allSubTypesFlattened = allTypesFlattened
    .filter((l) => l?.labels && l.labels.length > 0)
    .flatMap((l) => l.labels ?? []) as Label[];
  return allSubTypesFlattened.find((t) => t?.resourcePath === name);
};

export enum Resolution {
  SOLVED = 'SOLVED',
  REFERRED_VIA_EXCHANGE = 'REFERRED_VIA_EXCHANGE',
  CONNECTED = 'CONNECTED',
  REGISTERED_EXTERNAL_SYSTEM = 'REGISTERED_EXTERNAL_SYSTEM',
  SELF_SERVICE = 'SELF_SERVICE',
  INTERNAL_SERVICE = 'INTERNAL_SERVICE',
  CLOSED = 'CLOSED',
  BACK_TO_MANAGER = 'BACK_TO_MANAGER',
  BACK_TO_HR = 'BACK_TO_HR',
  REFER_TO_CONTACTSUNDSVALL = 'REFER_TO_CONTACTSUNDSVALL',
  REFER_TO_PHONE = 'REFER_TO_PHONE',
  REGISTERED = 'REGISTERED',
  SENT_MESSAGE = 'SENT_MESSAGE',
  NEED_MET = 'NEED_MET',
  RECRUITED_FEWER = 'RECRUITED_FEWER',
  RECRUITED_MORE = 'RECRUITED_MORE',
  CANCELLED = 'CANCELLED',
  SECURE_APPBOX = 'SECURE_APPBOX',
  BACK_TO_CONTACT_SUNDSVALL = 'BACK_TO_CONTACT_SUNDSVALL',
  FORWARDED_TO_DRAKFASTIGHETER = 'FORWARDED_TO_DRAKFASTIGHETER',
  FORWARDED_TO_EXTERNAL_LANDLORD = 'FORWARDED_TO_EXTERNAL_LANDLORD',
  FORWARDED_TO_INTERNAL_CONTRACTOR = 'FORWARDED_TO_INTERNAL_CONTRACTOR',
  FORWARDED_TO_EXTERNAL_CONTRACTOR = 'FORWARDED_TO_EXTERNAL_CONTRACTOR',
  GRANTED = 'GRANTED',
  REJECTED = 'REJECTED',
  WITHDRAWN = 'WITHDRAWN',
  DISMISSED = 'DISMISSED',
  INFORMED = 'INFORMED',
  GUIDED = 'GUIDED',
  ACTIONED = 'ACTIONED',
  PREPARED = 'PREPARED',
  REFERRED = 'REFERRED',
  HANDED_OVER = 'HANDED_OVER',
  SOLVED_FEEDBACK_VIA_PHONE = 'SOLVED_FEEDBACK_VIA_PHONE',
  SOLVED_FEEDBACK_VIA_FUNCTION_MAILBOX = 'SOLVED_FEEDBACK_VIA_FUNCTION_MAILBOX',
  CLOSED_MISSING_FEEDBACK = 'CLOSED_MISSING_FEEDBACK',
  SERVICE_CALL = 'SERVICE_CALL',
  NO_DIGITAL_SOLUTION = 'NO_DIGITAL_SOLUTION',
  MANUAL_DOCUMENT_HANDLING = 'MANUAL_DOCUMENT_HANDLING',
  UNKNOWN = 'UNKNOWN',
  ERRAND_STATUS = 'ERRAND_STATUS',
  SUPPLEMENT = 'SUPPLEMENT',
}

export enum ResolutionLabelLOP {
  CLOSED = 'Avslutat',
  BACK_TO_MANAGER = 'Åter till chef',
  BACK_TO_HR = 'Åter till HR',
  REGISTERED_EXTERNAL_SYSTEM = 'Registrerat i annat system',
}

export enum ResolutionLabelIK {
  REFER_TO_CONTACTSUNDSVALL = 'Hänvisat till Kontakt Sundsvall',
  SELF_SERVICE = 'Hänvisat till självservice',
  SOLVED = 'Informerat / Intern Kundtjänst har löst ärendet',
  REFER_TO_PHONE = 'Behöver återkomma/hänvisat till telefontid',
  REGISTERED = 'Tagit emot/registrerat/paketerat ärende',
  CONNECTED = 'Kopplat samtal',
  SENT_MESSAGE = 'Skickat ett meddelande',
}

/** KS codes selectable since 2026-10-21 (DRAKEN-5029), in picker order. */
export enum ResolutionLabelKS {
  INFORMED = 'Informerat',
  GUIDED = 'Guidat',
  ACTIONED = 'Åtgärdat',
  PREPARED = 'Förberett',
  REFERRED = 'Hänvisat',
  HANDED_OVER = 'Överlämnat',
  SERVICE_CALL = 'Tjänstesamtal',
  NO_DIGITAL_SOLUTION = 'Ingen digital lösning',
  MANUAL_DOCUMENT_HANDLING = 'Manuell hantering av handling',
  UNKNOWN = 'Okänt',
  ERRAND_STATUS = 'Ärendestatus',
  SUPPLEMENT = 'Komplettering',
}

/** KS codes retired 2026-10-21. Display only, for errands closed before that. */
export enum ResolutionLabelKSLegacy {
  SOLVED = 'Löst av Kontakt Sundsvall',
  REFERRED_VIA_EXCHANGE = 'Vidarebefordrat via växelprogrammet',
  CONNECTED = 'Kopplat samtal',
  REGISTERED_EXTERNAL_SYSTEM = 'Registrerat i annat system',
  SELF_SERVICE = 'Hänvisat till självservice',
  INTERNAL_SERVICE = 'Hänvisat till intern service',
  REFERRED_TO_RETURN = 'Hänvisat att återkomma',
  SECURE_APPBOX = 'SecureAppbox',
}

/** When to use a KS code; shown on demand in the close modal. Codes without one get no info button. */
export const ResolutionDescriptionKS: Partial<Record<keyof typeof ResolutionLabelKS, string>> = {
  INFORMED:
    'Jag har gett kunden den allmänna fakta som behövdes för att ärendet ska anses avslutat direkt vid första kontakt.',
  GUIDED:
    'Jag har hjälpt kunden att förstå sina alternativ eller navigera i en process så att de själva kan gå vidare.',
  ACTIONED: 'Jag har använt det verksamhetsspecifika system som krävs och utfört ärendet enligt överenskommelsen.',
  PREPARED: 'Jag har lagt grunden och samlat in underlag för att ärendet ska hanteras med enkelhet hos handläggaren.',
  REFERRED:
    'Ärendet ska inte hanteras av Kontakt Sundsvall. Jag har kopplat samtal eller hänvisat till telefontider där ärendet fortsätter.',
  HANDED_OVER:
    'Jag har skickat vidare ett specifikt ärende för formell handläggning eller politisk styrning då det kräver specialistkompetens.',
};

/** Code the source errand is closed with when forwarded or handed over. */
export const forwardResolution = (): Resolution =>
  isKC() ? Resolution.PREPARED : Resolution.REGISTERED_EXTERNAL_SYSTEM;

/** KC's handler confirms or changes that code in the close modal right after (DRAKEN-5139). */
export const choosesResolutionAfterForward = (): boolean => isKC();

export enum ResolutionLabelKA {
  SOLVED = 'Löst av Kontaktcenter',
  REGISTERED_EXTERNAL_SYSTEM = 'Vidarebefordrad (ärendet har överlämnats till annan funktion)',
}
export enum ResolutionLabelROB {
  NEED_MET = 'Behov uppfyllt',
  RECRUITED_FEWER = 'Rekryterat färre',
  RECRUITED_MORE = 'Rekryterat fler',
  CANCELLED = 'Avbruten',
}

export enum ResolutionLabelBOU {
  SOLVED = 'Löst',
  BACK_TO_CONTACT_SUNDSVALL = 'Åter till Kontakt Sundsvall',
}

export enum ResolutionLabelAOT {
  GRANTED = 'Beviljat',
  REJECTED = 'Avslag',
  WITHDRAWN = 'Återkallat av sökanden',
  DISMISSED = 'Avskrivet',
  CLOSED = 'Avslutat',
}

export enum ResolutionLabelSE {
  SOLVED = 'Löst',
  SOLVED_FEEDBACK_VIA_PHONE = 'Löst och återkopplat via telefon',
  SOLVED_FEEDBACK_VIA_FUNCTION_MAILBOX = 'Löst och återkopplat via funktionsbrevlåda',
  CLOSED_MISSING_FEEDBACK = 'Stängt pga saknad återkoppling',
  BACK_TO_CONTACT_SUNDSVALL = 'Åter till Kontakt Sundsvall',
}

export enum ResolutionLabelLOK {
  SOLVED = 'Löst av VoF/IAF Lokalplanering',
  FORWARDED_TO_DRAKFASTIGHETER = 'Vidarebefordrat till Drakfastigheter',
  FORWARDED_TO_EXTERNAL_LANDLORD = 'Vidarebefordrat till extern hyresvärd',
  FORWARDED_TO_INTERNAL_CONTRACTOR = 'Vidarebefordrat till intern entreprenör',
  FORWARDED_TO_EXTERNAL_CONTRACTOR = 'Vidarebefordrat till extern entreprenör',
}
export interface SupportStakeholderFormModel extends SupportStakeholder {
  stakeholderType: SupportStakeholderType;
  internalId: string;
  organizationNumber?: string;
  personId?: string;
  personNumber?: string;
  title?: string;
  referenceNumber?: string;
  emails: { value: string }[];
  phoneNumbers: { value: string }[];
  username?: string;
  administrationCode?: string;
  administrationName?: string;
  department?: string;
  orgName?: string;
}

export const emptyContact: SupportStakeholderFormModel = {
  stakeholderType: SupportStakeholderTypeEnum.PERSON,
  internalId: '',
  externalId: '',
  personNumber: '',
  organizationNumber: '',
  externalIdType: isKC() ? ExternalIdType.PRIVATE : ExternalIdType.EMPLOYEE,
  username: '',
  firstName: '',
  lastName: '',
  address: '',
  zipCode: '',
  careOf: '',
  country: '',
  emails: [],
  phoneNumbers: [],
  contactChannels: [],
};

export const defaultSupportErrandInformation: SupportErrand | any = {
  id: '',
  title: '',
  priority: 'MEDIUM',
  category: '',
  type: '',
  labels: [],
  contactReason: '',
  contactReasonDescription: undefined,
  businessRelated: false,
  status: 'NEW',
  suspension: {
    suspendedFrom: undefined,
    suspendedTo: undefined,
  },
  assignedUserId: undefined,
  assignedGroupId: undefined,
  resolution: 'INFORMED',
  channel: 'PHONE',
  municipalityId: process.env.NEXT_PUBLIC_MUNICIPALITY_ID,
  description: '',
  messageContact: 'false',
  contactMeans: 'useEmail',
  messageEmail: '',
  messagePhone: '',
  messageBody: '',
  newMessageAttachment: undefined,
  messageAttachments: [],
  contacts: [],
  newAttachment: undefined,
  attachments: [],
  externalTags: [],
  parameters: [],
};

export const isOpenEErrand: (supportErrand: SupportErrand) => boolean = (supportErrand) => {
  return !!supportErrand?.externalTags?.find((tag) => tag.key === 'caseId')?.value;
};

const MIGRATED_ERRAND_CHANNEL: keyof typeof Channels = 'MIGRATION';

export const isSupportMigratedErrand = (errand: Pick<SupportErrand, 'channel'> | undefined): boolean =>
  errand?.channel === MIGRATED_ERRAND_CHANNEL;

export const isSupportErrandLocked: (errand: SupportErrand) => boolean = (errand) => {
  return (
    errand?.status === Status.SOLVED ||
    errand?.status === Status.SUSPENDED ||
    errand?.status === Status.ASSIGNED ||
    errand?.status === Status.REOPENED
  );
};

export const useSupportErrands = (
  municipalityId: string,
  page?: number,
  size?: number,
  filter?: { [key: string]: string | boolean | number },
  sort?: { [key: string]: 'asc' | 'desc' },
  extraParameters?: { [key: string]: string }
): SupportErrandsData => {
  const toastMessage = useSnackbar();
  const setIsLoading = useConfigStore((s) => s.setIsLoading);
  const setSupportErrands = useSupportStore((s) => s.setSupportErrands);
  const supportErrands = useSupportStore((s) => s.supportErrands);
  const setNewSupportErrands = useUiSettingsStore((s) => s.setNewErrands);
  const newSupportErrands = useUiSettingsStore((s) => s.newErrands);
  const setOngoingSupportErrands = useUiSettingsStore((s) => s.setOngoingErrands);
  const ongoingSupportErrands = useUiSettingsStore((s) => s.ongoingErrands);
  const setSuspendedSupportErrands = useUiSettingsStore((s) => s.setSuspendedErrands);
  const suspendedSupportErrands = useUiSettingsStore((s) => s.suspendedErrands);
  const setAssignedSupportErrands = useUiSettingsStore((s) => s.setAssignedErrands);
  const assignedSupportErrands = useUiSettingsStore((s) => s.assignedErrands);
  const setSolvedSupportErrands = useUiSettingsStore((s) => s.setClosedErrands);
  const solvedSupportErrands = useUiSettingsStore((s) => s.closedErrands);

  const fetchErrands = useCallback(
    async (page: number = 0) => {
      setIsLoading(true);
      setNewSupportErrands(null);
      setOngoingSupportErrands(null);
      setSuspendedSupportErrands(null);
      setAssignedSupportErrands(null);
      setSolvedSupportErrands(null);
      setSupportErrands({ ...supportErrands, isLoading: true });

      const errandPromise = getSupportErrands(municipalityId, page, size, filter, sort)
        .then((res) => {
          setSupportErrands({ ...res, isLoading: false });
        })
        .catch(() => {
          toastMessage({
            position: 'bottom',
            closeable: false,
            message: 'Ärenden kunde inte hämtas',
            status: 'error',
          });
        });

      const sidebarUpdatePromises = [
        getSupportErrandsCount(municipalityId, { ...filter, status: Status.NEW })
          .then((res) => {
            setNewSupportErrands(res);
          })
          .catch(() => {
            setNewSupportErrands(0);
            toastMessage({
              position: 'bottom',
              closeable: false,
              message: 'Nya ärenden kunde inte hämtas',
              status: 'error',
            });
          }),

        getSupportErrandsCount(municipalityId, {
          ...filter,
          status: isROB() ? ongoingStatusesROB.join(',') : ongoingStatuses.join(','),
        })
          .then((res) => {
            setOngoingSupportErrands(res);
          })
          .catch(() => {
            setOngoingSupportErrands(0);
            toastMessage({
              position: 'bottom',
              closeable: false,
              message: 'Pågående ärenden kunde inte hämtas',
              status: 'error',
            });
          }),

        getSupportErrandsCount(municipalityId, { ...filter, status: `${Status.SUSPENDED}` })
          .then((res) => {
            setSuspendedSupportErrands(res);
          })
          .catch(() => {
            setSuspendedSupportErrands(0);
            toastMessage({
              position: 'bottom',
              closeable: false,
              message: 'Parkerade ärenden kunde inte hämtas',
              status: 'error',
            });
          }),

        getSupportErrandsCount(municipalityId, { ...filter, status: `${Status.ASSIGNED}` })
          .then((res) => {
            setAssignedSupportErrands(res);
          })
          .catch(() => {
            setAssignedSupportErrands(0);
            toastMessage({
              position: 'bottom',
              closeable: false,
              message: 'Tilldelade ärenden kunde inte hämtas',
              status: 'error',
            });
          }),

        getSupportErrandsCount(municipalityId, { ...filter, status: Status.SOLVED })
          .then((res) => {
            setSolvedSupportErrands(res);
          })
          .catch(() => {
            setSolvedSupportErrands(0);
            toastMessage({
              position: 'bottom',
              closeable: false,
              message: 'Avslutade ärenden kunde inte hämtas',
              status: 'error',
            });
          }),
      ];

      return Promise.allSettled([errandPromise, ...sidebarUpdatePromises]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      setSupportErrands,
      setNewSupportErrands,
      setOngoingSupportErrands,
      setSuspendedSupportErrands,
      setAssignedSupportErrands,
      setSolvedSupportErrands,
      supportErrands,
      newSupportErrands,
      ongoingSupportErrands,
      suspendedSupportErrands,
      assignedSupportErrands,
      solvedSupportErrands,
      size,
      filter,
      sort,
      toastMessage,
    ]
  );

  useEffect(() => {
    if (typeof page !== 'undefined' && size && size > 0) {
      fetchErrands().then(() => setIsLoading(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, size, sort]);

  useEffect(() => {
    if (supportErrands.page !== undefined && page !== supportErrands.page) {
      fetchErrands(page).then(() => setIsLoading(false));
    }
    //eslint-disable-next-line
  }, [page]);

  return supportErrands;
};

export const getSupportErrandById: (
  id: string,
  municipalityId: string
) => Promise<{ errand: SupportErrand; error?: string }> = (id, municipalityId) => {
  let url = `supporterrands/${municipalityId}/${id}`;
  return apiService
    .get<ApiSupportErrand>(url)
    .then((res: any) => {
      const errand = mapApiSupportErrandToSupportErrand(res.data);
      return { errand };
    })
    .catch(
      (e) =>
        ({ errand: undefined as unknown as SupportErrand, error: e.response?.status ?? 'UNKNOWN ERROR' } as {
          errand: SupportErrand;
          error?: string;
        })
    );
};

export const getSupportErrandByErrandNumber: (
  errandnumber: string
) => Promise<{ errand: SupportErrand; error?: string }> = (errandnumber) => {
  let url = `supporterrands/errandnumber/${errandnumber}`;
  return apiService
    .get<ApiSupportErrand>(url)
    .then((res: any) => {
      const errand = mapApiSupportErrandToSupportErrand(res.data);
      return { errand };
    })
    .catch(
      (e) =>
        ({ errand: undefined as unknown as SupportErrand, error: e.response?.status ?? 'UNKNOWN ERROR' } as {
          errand: SupportErrand;
          error?: string;
        })
    );
};

export const supportErrandIsEmpty: (errand: SupportErrand) => boolean = (errand) => {
  if (!errand) {
    return true;
  }
  if (appConfig.features.useLabelCategorization) {
    // LEGACY_CLASSIFICATION: a classification alone counts as categorized
    return !errand.id || (!errand.category && !hasClassification(errand));
  }
  if (
    !errand?.id ||
    !errand?.classification ||
    errand?.classification.category === 'NONE' ||
    errand?.classification.type === 'NONE' ||
    errand?.category === '' ||
    errand?.type === ''
  ) {
    return true;
  }
  return false;
};

const ORGANIZATION_NUMBER_PATTERN = /^(\d{2})?\d{6}-?\d{4}$/;

/**
 * Resolve org number for a stakeholder, preferring the dedicated parameter, then the backend-resolved number, and lastly externalId for legacy org stakeholders.
 *
 * @param s Stakeholder potentially with organizationNumber field
 * @returns string organization number
 */
export const getStakeholderOrganizationNumber = (
  s: SupportStakeholder & { organizationNumber?: string }
): string | undefined =>
  s.parameters?.find((p) => p.key === 'organizationNumber')?.values?.[0] ||
  s.organizationNumber ||
  (isOrganizationExternalIdType(s.externalIdType) && ORGANIZATION_NUMBER_PATTERN.test(s.externalId ?? '')
    ? s.externalId
    : undefined);

/**
 * The organisation name a stakeholder carries. Only an organisation has one, so a person keeps none however the
 * record looks: that is what makes a document print their first and last name rather than their first alone. A
 * legacy organisation, registered before the service had a field of its own, kept its name in firstName and still
 * falls back to it.
 */
const organizationNameOf = (s: SupportStakeholder): string =>
  isOrganizationExternalIdType(s.externalIdType) ? s.organizationName || s.firstName || '' : '';

/** The errand's registry number, which its decision carries under the same name. */
export const EXTERNAL_CASE_REGISTRATION_NUMBER_KEY = 'externalCaseRegistrationNumber';
export const EXTERNAL_CASE_REGISTRATION_NUMBER_DISPLAY_NAME = 'Diarienummer';
/** Same parameter key and name as katla-aot uses when an errand is registered there. */
export const PREMISES_MUNICIPALITY_KEY = 'premisesMunicipalityId';
export const PREMISES_MUNICIPALITY_DISPLAY_NAME = 'Kommun';
const TIMRA_MUNICIPALITY_ID = '2262';

// Read the first value of an errand parameter by key.
export const getErrandParameterValue = (parameters: CParameter[] | undefined, key: string): string =>
  parameters?.find((parameter) => parameter.key === key)?.values?.[0] ?? '';

/**
 * The municipality of the premises, which is the municipality the permit belongs to and the one every document
 * about it is issued in. An errand registered before the e-service asked for it carries none.
 */
export const premisesMunicipalityOf = (parameters: CParameter[] | undefined): string =>
  getErrandParameterValue(parameters, PREMISES_MUNICIPALITY_KEY);

/**
 * Which municipality's copy of a template a document of the errand is rendered from, and none for an errand that
 * names no municipality, which renders in the draken's own as every document always has.
 */
export const documentMunicipalityOf = (parameters: CParameter[] | undefined): string | undefined =>
  premisesMunicipalityOf(parameters) || undefined;

/** Timrå keeps its errands in its own registry, so an errand there needs the registry number. */
export const requiresExternalCaseRegistrationNumber = (parameters: CParameter[] | undefined): boolean =>
  premisesMunicipalityOf(parameters) === TIMRA_MUNICIPALITY_ID;

export const lacksRequiredExternalCaseRegistrationNumber = (parameters: CParameter[] | undefined): boolean =>
  requiresExternalCaseRegistrationNumber(parameters) &&
  !getErrandParameterValue(parameters, EXTERNAL_CASE_REGISTRATION_NUMBER_KEY).trim();

// Set (or replace) an errand parameter by key while keeping the other parameters intact.
// An empty value removes the parameter so we don't persist blank entries.
export const upsertErrandParameter = (
  parameters: CParameter[] = [],
  key: string,
  value: string,
  displayName?: string
): CParameter[] => {
  const otherParameters = parameters.filter((parameter) => parameter.key !== key);
  if (!value?.trim()) {
    return otherParameters;
  }
  return [...otherParameters, { key, displayName, values: [value] }];
};

const supportErrandDefaultProps = (s: CSupportStakeholder) => {
  return {
    organizationName: organizationNameOf(s),
    stakeholderType: mapExternalIdTypeToStakeholderType(s),
    username: s.parameters?.find((p) => p.key === 'username')?.values?.[0],
    administrationCode: s.parameters?.find((p) => p.key === 'administrationCode')?.values?.[0],
    administrationName: s.parameters?.find((p) => p.key === 'administrationName')?.values?.[0],
    title: s.parameters?.find((p) => p.key === 'title')?.values?.[0],
    referenceNumber: s.parameters?.find((p) => p.key === 'referenceNumber')?.values?.[0],
    department: s.parameters?.find((p) => p.key === 'department')?.values?.[0],
    organizationNumber: getStakeholderOrganizationNumber(s),
  };
};

export const mapApiSupportErrandToSupportErrand: (e: ApiSupportErrand) => SupportErrand = (e) => {
  try {
    const labelPath = (classification: string) =>
      e.labels?.find((l) => l.classification === classification)?.resourcePath ?? '';
    const classificationValue = (value?: string) => (value === 'NONE' ? '' : value) || '';
    const ierrand: SupportErrand = {
      ...e,
      category: appConfig.features.useLabelCategorization
        ? labelPath('CATEGORY') || labelPath('DEPARTMENT')
        : classificationValue(e.classification?.category),
      type: appConfig.features.useLabelCategorization ? labelPath('TYPE') : classificationValue(e.classification?.type),
      subType: appConfig.features.useLabelCategorization ? labelPath('SUBTYPE') : '',
      contactReason: e.contactReason,
      contactReasonDescription: e.contactReasonDescription,
      businessRelated: e.businessRelated,
      labels: e.labels || [],
      caseId: e.externalTags?.find((t) => t.key === 'caseId')?.value,
      description: sanitized(e?.description ?? ''),
      customer: (e.stakeholders
        ?.filter((s) => s.role === 'PRIMARY')
        ?.map((s) => ({
          ...s,
          ...supportErrandDefaultProps(s),
          newRole: 'PRIMARY',
          internalId: uuidv4(),
          emails: (s.contactChannels ?? [])
            .filter((c) => c.type === ContactChannelType.EMAIL || c.type === ContactChannelType.Email)
            .map((c) => ({ value: c.value })),
          phoneNumbers: (s.contactChannels ?? [])
            .filter((c) => c.type === ContactChannelType.PHONE || c.type === ContactChannelType.Phone)
            .map((c) => ({ value: c.value })),
        })) ?? []) as SupportStakeholderFormModel[],
      contacts: (e.stakeholders
        ?.filter((s) => s.role !== 'PRIMARY')
        ?.map((s) => ({
          ...s,
          ...supportErrandDefaultProps(s),
          newRole: s.role as string,
          internalId: uuidv4(),
          emails: (s.contactChannels ?? [])
            .filter((c) => c.type === ContactChannelType.EMAIL || c.type === ContactChannelType.Email)
            .map((c) => ({ value: c.value })),
          phoneNumbers: (s.contactChannels ?? [])
            .filter((c) => c.type === ContactChannelType.PHONE || c.type === ContactChannelType.Phone)
            .map((c) => ({ value: c.value })),
        })) ?? []) as SupportStakeholderFormModel[],
    };
    return ierrand;
  } catch (e) {
    console.error('Error: could not map errands.', e);
    throw e;
  }
};

const handleErrandResponse: (res: ApiSupportErrand[]) => SupportErrand[] = (res) => {
  const errands = res.map(mapApiSupportErrandToSupportErrand);
  return errands;
};

export const getSupportErrands: (
  municipalityId: string,
  page?: number,
  size?: number,
  filter?: { [key: string]: string | boolean | number },
  sort?: { [key: string]: 'asc' | 'desc' }
) => Promise<SupportErrandsData> = (municipalityId, page = 0, size = 10, filter = {}, sort = { modified: 'desc' }) => {
  if (!municipalityId) {
    return Promise.reject('Municipality id missing');
  }
  let url = `supporterrands/${municipalityId}?page=${page}&size=${size}`;
  const filterQuery = Object.keys(filter)
    .map((key) => key + '=' + filter[key])
    .join('&');
  const sortQuery = `${Object.keys(sort)
    .map((key) => `sort=${key}%2C${sort[key]}`)
    .join('&')}`;
  url = filterQuery ? `supporterrands/${municipalityId}?page=${page}&size=${size}&${filterQuery}` : url;
  url = sortQuery ? `${url}&${sortQuery}` : url;
  return apiService
    .get<PagedApiSupportErrands>(url)
    .then((res) => {
      const response = {
        errands: handleErrandResponse(res.data.content),
        page: res.data.pageable.pageNumber,
        size: res.data.pageable.pageSize,
        totalPages: res.data.totalPages,
        totalElements: res.data.totalElements,
        labels: [],
      } as SupportErrandsData;
      return response;
    })
    .catch((e) => {
      console.error('Error: could not fetch errands.', e);
      return { errands: [], labels: [], error: e.response?.status ?? 'UNKNOWN ERROR' } as SupportErrandsData;
    });
};

export const getSupportErrandsCount: (
  municipalityId: string,
  filter?: { [key: string]: string | boolean | number }
) => Promise<any> = (municipalityId, filter = {}) => {
  if (!municipalityId) {
    return Promise.reject('Municipality id missing');
  }
  const filterQuery = Object.keys(filter)
    .map((key) => key + '=' + filter[key])
    .join('&');
  const url = `countsupporterrands/${municipalityId}?${filterQuery}`;
  return apiService
    .get<any>(url)
    .then((res) => {
      return res.data.count;
    })
    .catch((e): null => {
      return null;
    });
};

/** What a new errand can be created with instead of the defaults. */
export type NewSupportErrandPrefill = Pick<
  Partial<SupportErrandDto>,
  'labels' | 'stakeholders' | 'jsonParameters' | 'parameters'
>;

export const initiateSupportErrand: (
  municipalityId: string,
  prefill?: NewSupportErrandPrefill
) => Promise<any | Partial<SupportErrandDto>> = (municipalityId, prefill = {}) => {
  return apiService
    .post<ApiSupportErrand, NewSupportErrandPrefill>(`newerrand/${municipalityId}`, prefill)
    .then((res) => {
      return mapApiSupportErrandToSupportErrand(res.data);
    })
    .catch((e) => {
      console.error('Something went wrong when initiating errand');
      throw e;
    });
};

interface UpdateResponse {
  notes: boolean;
  attachments: boolean;
  errand: ApiSupportErrand | boolean;
}

type AllSettledResponse = ({ status: 'fulfilled'; value: any } | { status: 'rejected'; reason: any })[];

export const updateSupportErrand: (
  municipalityId: string,
  formdata: Partial<RegisterSupportErrandFormModel>
) => Promise<UpdateResponse> = async (municipalityId, formdata) => {
  let responseObj: UpdateResponse = {
    notes: false,
    attachments: false,
    errand: false,
  };

  if (formdata.notes && formdata.id) {
    try {
      const noteRes = await saveSupportNote(formdata.id, municipalityId, formdata.notes);
      responseObj.notes = noteRes;
    } catch (e) {
      responseObj.notes = false;
    }
  } else {
    responseObj.notes = true;
  }

  if (formdata.attachments && formdata.attachments.length > 0) {
    try {
      const attachmentRes: AllSettledResponse = await saveSupportAttachments(
        formdata.id!,
        municipalityId,
        formdata.attachments as { file: File }[]
      );
      responseObj.attachments = attachmentRes.every((r) => r.status === 'fulfilled');
    } catch (e) {
      responseObj.attachments = false;
    }
  } else {
    responseObj.attachments = true;
  }

  const stakeholders = buildStakeholdersList(formdata);

  const data: Partial<SupportErrandDto> = {
    ...(formdata.title && { title: formdata.title }),
    ...(formdata.priority && {
      priority: formdata.priority,
    }),
    // With label categorization the category/type fields hold label paths, not a classification.
    ...(formdata.category &&
      formdata.type &&
      !appConfig.features.useLabelCategorization && {
        classification: {
          category: formdata.category,
          type: formdata.type,
        },
      }),
    labels: (formdata.labels ?? []).map((label): Label => ({ ...label, labels: undefined })),
    ...(formdata.contactReason && { contactReason: formdata.contactReason }),
    ...(typeof formdata.contactReasonDescription !== 'undefined' && {
      contactReasonDescription: formdata.contactReasonDescription,
    }),
    businessRelated: !!formdata.businessRelated,
    ...(formdata.status && { status: formdata.status }),
    ...(formdata.status && {
      suspension: {
        suspendedFrom: undefined,
        suspendedTo: undefined,
      },
    }),
    ...(formdata.resolution && { resolution: formdata.resolution }),
    ...(formdata.escalationEmail && { escalationEmail: formdata.escalationEmail }),
    ...(formdata.channel && { channel: formdata.channel }),
    ...(formdata.description && { description: formdata.description }),
    ...(formdata.assignedUserId && { assignedUserId: formdata.assignedUserId }),
    ...{ stakeholders: stakeholders },
    externalTags: (formdata.externalTags || []).filter((t) => t.key !== 'caseId'),
    parameters: formdata.parameters || [],
  };
  if (formdata.caseId) {
    data.externalTags!.push({
      key: 'caseId',
      value: formdata.caseId,
    });
  }

  return apiService
    .patch<ApiSupportErrand, Partial<SupportErrandDto>>(`supporterrands/${municipalityId}/${formdata.id}`, data)
    .then(() => {
      responseObj.errand = true;
      // Editing an errand is taken as "keep me posted on this one".
      void ensureErrandSubscription(municipalityId, formdata.id);
      return responseObj;
    })
    .catch((e) => {
      console.error('Something went wrong when patching errand');
      throw e;
    });
};

export const validateAction: (errand: SupportErrand, user: User) => boolean = (errand, user) => {
  let allowed = false;
  if (user.username.toLocaleLowerCase() === errand?.assignedUserId?.toLocaleLowerCase()) {
    allowed = true;
  }
  return allowed;
};

export const setSupportErrandAdmin: (
  errandId: string,
  municipalityId: string,
  assignedUserId: string,
  status?: Status,
  assigner?: string
) => Promise<boolean> = async (errandId, municipalityId, assignedUserId, status?, assigner?) => {
  const data: Partial<SupportErrandDto> = { assignedUserId, status };

  return apiService
    .patch<ApiSupportErrand, Partial<SupportErrandDto>>(`supporterrands/${municipalityId}/${errandId}/admin`, data)
    .then(() => {
      // Taking an errand yourself is the clearest "this one is mine" signal there is, so subscribe.
      // Assigning it to someone else cannot subscribe them from here: a subscription always belongs
      // to the logged in user, so that case has to be handled by the API.
      if (assigner && assignedUserId === assigner) {
        void ensureErrandSubscription(municipalityId, errandId);
      }
      return true;
    })
    .catch((e) => {
      console.error('Something went wrong when patching errand');
      throw e;
    });
};

/**
 * Whether the errand carries an applicant the process can use. pw-alkt reads the permit holder from
 * the PRIMARY stakeholder's partyId (`SupportManagementMapper`), so one without an identity is not
 * enough: the process would die on it a few steps later.
 */
export const supportErrandHasAnIdentifiedApplicant = (errand: Pick<SupportErrand, 'customer'> | undefined): boolean =>
  (errand?.customer ?? []).some((stakeholder) => !!stakeholder.externalId?.trim());

const REJECTED_BY_SERVICE_STATUS = 400;

const MESSAGES_WITHOUT_A_REASON = ['Constraint Violation', 'Bad Request', 'Request failed', 'Internal server error'];

export const supportErrandRejectionReason = (error: unknown): string | undefined => {
  const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
  if (response?.status !== REJECTED_BY_SERVICE_STATUS) return undefined;

  const message = response.data?.message?.trim();
  return message && !MESSAGES_WITHOUT_A_REASON.includes(message) ? message : undefined;
};

/** Replaces the errand's JSON documents; the caller sends every document to keep (see `upsertJsonParameter`). */
export const saveSupportErrandJsonParameters: (
  errandId: string,
  municipalityId: string,
  jsonParameters: CJsonParameter[]
) => Promise<boolean> = async (errandId, municipalityId, jsonParameters) => {
  return apiService
    .patch<ApiSupportErrand, Partial<SupportErrandDto>>(`supporterrands/${municipalityId}/${errandId}`, {
      jsonParameters,
    })
    .then(() => true)
    .catch((e) => {
      console.error('Something went wrong when patching errand json parameters');
      throw e;
    });
};

export const setSupportErrandStatus: (
  errandId: string,
  municipalityId: string,
  status: Status
) => Promise<boolean> = async (errandId, municipalityId, status) => {
  const data: Partial<SupportErrandDto> = { status, suspension: { suspendedFrom: undefined, suspendedTo: undefined } };

  return apiService
    .patch<ApiSupportErrand, Partial<SupportErrandDto>>(`supporterrands/${municipalityId}/${errandId}`, data)
    .then(() => {
      return true;
    })
    .catch((e) => {
      console.error('Something went wrong when patching errand');
      throw e;
    });
};

export const closeSupportErrand: (
  errandId: string,
  municipalityId: string,
  resolution: Resolution
) => Promise<boolean> = async (errandId, municipalityId, resolution) => {
  const data: Partial<SupportErrandDto> = { status: Status.SOLVED, resolution };

  return apiService
    .patch<ApiSupportErrand, Partial<SupportErrandDto>>(`supporterrands/${municipalityId}/${errandId}`, data)
    .then(() => {
      return true;
    })
    .catch((e) => {
      console.error('Something went wrong when patching errand');
      throw e;
    });
};

export const setSuspension: (
  errandId: string,
  municipalityId: string,
  status: Status,
  date: string,
  comment: string
) => Promise<boolean> = async (errandId, municipalityId, status, date, comment) => {
  if (status === Status.SUSPENDED && (date === '' || dayjs().isAfter(dayjs(date)))) {
    return Promise.reject('Invalid date');
  }
  const data: Partial<SupportErrandDto> = {
    status,
    suspension: {
      suspendedFrom: status === Status.SUSPENDED ? dayjs().toISOString() : undefined,
      suspendedTo: status === Status.SUSPENDED ? dayjs(date).set('hour', 7).toISOString() : undefined,
    },
  };

  return apiService
    .patch<ApiSupportErrand, Partial<SupportErrandDto>>(`supporterrands/${municipalityId}/${errandId}`, data)
    .then(async () => {
      if (status === Status.SUSPENDED && comment) {
        const note = await saveSupportNote(errandId, municipalityId, comment);
      }
      return true;
    })
    .catch((e) => {
      console.error('Something went wrong when suspending errand');
      throw e;
    });
};

export const forwardSupportErrand: (
  user: User,
  errand: SupportErrand,
  municipalityId: string,
  data: ForwardFormProps,
  supportAttachment: SupportAttachment[]
) => Promise<boolean> = async (user, errand, municipalityId, data, supportAttachment) => {
  if (!errand.id) {
    throw 'No errand id found. Cannot forward errand without id.';
  }
  if (!data.recipient) {
    throw 'No recipient found. Cannot forward errand without recipient.';
  }
  // Only the email is built from the message; a department forward (MEX, PT) may be sent without one.
  if (data.recipient === 'EMAIL' && !data.message) {
    throw 'No message found. Cannot forward errand by email without message.';
  }

  // The errand is closed when it's forwarded. If it has no handler (e.g. forwarded directly
  // from status NEW), assign the current user so the errand always has a responsible person.
  const assignSelfIfUnassigned = async () => {
    if (!errand.assignedUserId) {
      await setSupportErrandAdmin(errand.id!, municipalityId, user.username, undefined, user.username);
    }
  };

  let attachmentId = [] as string[];
  for (const att of supportAttachment) {
    attachmentId.push(att.id);
  }

  if (data.recipient == 'EMAIL') {
    const message: MessageRequest = {
      municipalityId: municipalityId,
      errandId: errand.id,
      contactMeans: 'email',
      recipientEmail: '',
      headerReplyTo: '',
      headerReferences: '',
      emails: data.emails,
      subject: `Överlämnat ärende #${errand.errandNumber} ${errand.channel === 'EMAIL' ? `- "${errand.title}"` : ''}`,
      htmlMessage: data.message,
      plaintextMessage: data.messageBodyPlaintext,
      senderName: user.name,
      phoneNumbers: [],
      attachments: [],
      existingAttachments: [],
      attachmentIds: attachmentId,
    };
    if (isKC()) {
      message.senderName = 'Kontakt  Sundsvall';
    }
    await sendMessage(message);
    await assignSelfIfUnassigned();
    return closeSupportErrand(errand.id, municipalityId, forwardResolution());
  } else if (data.recipient == 'DEPARTMENT' && data.department) {
    errand.stakeholders?.forEach((s) => {
      if (!s.firstName && !s.organizationName) {
        throw new Error('MISSING_NAME');
      }
    });
    delete data.existingEmail;
    delete data.newEmail;
    return apiService
      .post<ApiSupportErrand, Partial<ForwardFormProps>>(`supporterrands/${municipalityId}/${errand.id!}/forward`, data)
      .then(async () => {
        await assignSelfIfUnassigned();
        return closeSupportErrand(errand.id!, municipalityId, forwardResolution());
      })
      .catch((e: AxiosError) => {
        throw new Error(e.response?.data as string);
      });
  } else {
    throw new Error('Not implemented yet');
  }
};
