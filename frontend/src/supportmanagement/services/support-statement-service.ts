import type {
  ErrandAttachment,
  Statement,
  StatementOutcome,
} from '@common/data-contracts/supportmanagement/data-contracts';
import { apiService } from '@common/services/api-service';
import { renderTemplatePdf } from '@common/services/template-render-service';
import dayjs from 'dayjs';

import type { SupportMetadata } from './support-metadata-service';
import {
  isSupportStatementOtherCounterparty,
  supportStatementCounterpartyKey,
} from './support-statement-counterparties';

export const SupportStatementStatus = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

export type SupportStatementStatusName = (typeof SupportStatementStatus)[keyof typeof SupportStatementStatus];

/** The statuses a handler can set, in the order a statement runs through them. */
export const SUPPORT_STATEMENT_STATUSES: { status: SupportStatementStatusName; translationKey: string }[] = [
  { status: SupportStatementStatus.DRAFT, translationKey: 'common:statements.status.draft' },
  { status: SupportStatementStatus.ACTIVE, translationKey: 'common:statements.status.active' },
  { status: SupportStatementStatus.COMPLETED, translationKey: 'common:statements.status.completed' },
  { status: SupportStatementStatus.CANCELLED, translationKey: 'common:statements.status.cancelled' },
];

export const SupportStatementAttachmentKind = {
  REQUEST: 'REQUEST',
  RESPONSE: 'RESPONSE',
} as const;

export type SupportStatementAttachmentKindName =
  (typeof SupportStatementAttachmentKind)[keyof typeof SupportStatementAttachmentKind];

export const supportStatementAttachmentPurpose = (
  counterpartyName: string | undefined,
  kind: SupportStatementAttachmentKindName
): string => {
  const key = supportStatementCounterpartyKey(counterpartyName);
  return key ? `REFERRAL_${key}_${kind}` : `STATEMENT_${kind}`;
};

const kindOfPurpose = (purposeName: string | undefined): SupportStatementAttachmentKindName | undefined => {
  if (purposeName?.endsWith(`_${SupportStatementAttachmentKind.REQUEST}`)) {
    return SupportStatementAttachmentKind.REQUEST;
  }
  if (purposeName?.endsWith(`_${SupportStatementAttachmentKind.RESPONSE}`)) {
    return SupportStatementAttachmentKind.RESPONSE;
  }
  return undefined;
};

const STATEMENT_PURPOSE_PREFIXES = ['REFERRAL_', 'STATEMENT_'];

const isStatementPurpose = (purposeName: string | undefined): boolean =>
  !!purposeName &&
  STATEMENT_PURPOSE_PREFIXES.some((prefix) => purposeName.startsWith(prefix)) &&
  kindOfPurpose(purposeName) !== undefined;

export const supportStatementAttachmentIds = (statements: Statement[]): Set<string> =>
  new Set(
    statements
      .flatMap((statement) => statement.attachments ?? [])
      .map((attachment) => attachment.id)
      .filter((id): id is string => !!id)
  );

/**
 * A file the referral left behind: the referral was removed, the attachment on the errand was not.
 * Nothing is left behind until the referrals have been read, so an unknown set flags nothing.
 */
export const isStatementAttachmentWithoutItsStatement = (
  attachment: { id?: string; purpose?: { name?: string } },
  statementAttachmentIds: Set<string> | undefined
): boolean =>
  !!statementAttachmentIds &&
  isStatementPurpose(attachment.purpose?.name) &&
  !!attachment.id &&
  !statementAttachmentIds.has(attachment.id);

export const supportStatementPurposeDisplayName = (
  purposeName: string,
  metadata: SupportMetadata | undefined
): string =>
  (metadata?.attachmentPurposes ?? []).find((purpose) => purpose.name === purposeName)?.displayName ?? purposeName;

export interface SupportStatementForm {
  counterpartyName: string;
  label: string;
  dueAt: string;
  question: string;
  freeText: string;
  responseText: string;
  sentAt: string;
  respondedAt: string;
  status: SupportStatementStatusName;
  outcome: string;
}

const asDateField = (value: string | undefined): string =>
  value && dayjs(value).isValid() ? dayjs(value).format('YYYY-MM-DD') : '';

const asTimestamp = (value: string): string | undefined =>
  value && dayjs(value).isValid() ? dayjs(value).startOf('day').format() : undefined;

const nameGivenToTheReferral = (statement: Statement): string => {
  const title = statement.title ?? '';
  const isUnnamed =
    !isSupportStatementOtherCounterparty(statement.counterpartyName) || title === statement.counterpartyName;

  return isUnnamed ? '' : title;
};

export const supportStatementForm = (statement: Statement): SupportStatementForm => ({
  counterpartyName: statement.counterpartyName ?? '',
  label: nameGivenToTheReferral(statement),
  dueAt: asDateField(statement.dueAt),
  question: statement.question ?? '',
  // Support Management has no field of its own for the free text, so it travels in the description.
  freeText: statement.description ?? '',
  responseText: statement.responseText ?? '',
  sentAt: asDateField(statement.sentAt),
  respondedAt: asDateField(statement.respondedAt),
  status: (statement.status as SupportStatementStatusName) ?? SupportStatementStatus.DRAFT,
  outcome: statement.outcome ?? '',
});

const supportStatementTitle = (form: SupportStatementForm, afterTheAuthority: string): string =>
  isSupportStatementOtherCounterparty(form.counterpartyName)
    ? form.label.trim() || form.counterpartyName
    : afterTheAuthority;

export const supportStatementFields = (form: SupportStatementForm, title: string): SupportStatementFields => ({
  counterpartyName: form.counterpartyName,
  dueAt: asTimestamp(form.dueAt),
  title: supportStatementTitle(form, title),
  question: form.question,
  description: form.freeText,
  responseText: form.responseText,
  sentAt: asTimestamp(form.sentAt),
  respondedAt: asTimestamp(form.respondedAt),
  status: form.status,
  outcome: form.outcome || undefined,
});

/**
 * What a communication is written with. It has no counterparty to choose and no underlay to render, so it keeps
 * the recipient and the title it was created with rather than deriving them from a counterparty.
 */
export const supportCommunicationFields = (
  form: SupportStatementForm,
  recipient: string,
  title: string
): SupportStatementFields => ({
  type: SUPPORT_COMMUNICATION_TYPE,
  counterpartyName: recipient,
  title,
  description: form.freeText,
  responseText: form.responseText,
  dueAt: asTimestamp(form.dueAt),
  sentAt: asTimestamp(form.sentAt),
  respondedAt: asTimestamp(form.respondedAt),
  status: form.status,
  outcome: form.outcome || undefined,
});

export const supportStatementEdited = (form: SupportStatementForm, statement: Statement): boolean =>
  JSON.stringify(form) !== JSON.stringify(supportStatementForm(statement));

const problemOfADocumentOfItsOwn = (form: SupportStatementForm): string | undefined =>
  form.label.trim() ? undefined : 'common:statements.validation.document_name';

/** What keeps the underlay from being written at all: without these there is nothing to render. */
export const supportStatementUnderlayProblem = (form: SupportStatementForm): string | undefined => {
  if (!form.counterpartyName) return 'common:statements.validation.counterparty';
  if (!form.question.trim()) return 'common:statements.validation.template';
  return undefined;
};

export const isSupportStatementRemovable = (statement: Statement): boolean =>
  attachmentsOfKind(statement, SupportStatementAttachmentKind.RESPONSE).length === 0;

export const isSupportStatementAwaitingAnswer = (statement: Statement): boolean =>
  statement.status === SupportStatementStatus.ACTIVE;

export const isSupportStatementUnsent = (statement: Statement): boolean =>
  !statement.status || statement.status === SupportStatementStatus.DRAFT;

const hasLeftTheUnit = (form: SupportStatementForm): boolean =>
  form.status === SupportStatementStatus.ACTIVE || form.status === SupportStatementStatus.COMPLETED;

const problemOfASentStatement = (form: SupportStatementForm, statement: Statement): string | undefined => {
  if (attachmentsOfKind(statement, SupportStatementAttachmentKind.REQUEST).length === 0) {
    return 'common:statements.validation.underlay_missing';
  }
  if (!form.sentAt) return 'common:statements.validation.sent_at';
  return undefined;
};

const problemOfAnAnsweredStatement = (
  form: SupportStatementForm,
  statement: Statement,
  metadata: SupportMetadata | undefined
): string | undefined => {
  if (!form.outcome) return 'common:statements.validation.outcome_required';
  if (!outcomeMeansResponded(form.outcome, metadata)) return undefined;
  if (attachmentsOfKind(statement, SupportStatementAttachmentKind.RESPONSE).length === 0) {
    return 'common:statements.validation.response_missing';
  }
  if (!form.respondedAt) return 'common:statements.validation.responded_at';
  return undefined;
};

/**
 * What keeps a communication from being saved. It asks for no underlay and no counterparty of its own: the text
 * is the communication, and the recipient is the permit holder. A deadline is the handler's to leave out.
 */
const problemOfACommunication = (
  form: SupportStatementForm,
  metadata: SupportMetadata | undefined
): string | undefined => {
  if (!form.freeText.trim()) return 'common:communications.validation.text';
  if (form.outcome && form.status !== SupportStatementStatus.COMPLETED) {
    return 'common:statements.validation.outcome_needs_completed';
  }
  if (form.status !== SupportStatementStatus.COMPLETED) return undefined;
  if (!form.outcome) return 'common:statements.validation.outcome_required';
  if (!outcomeMeansResponded(form.outcome, metadata)) return undefined;
  return form.respondedAt ? undefined : 'common:statements.validation.responded_at';
};

export const supportStatementProblem = (
  form: SupportStatementForm,
  statement: Statement,
  metadata: SupportMetadata | undefined
): string | undefined => {
  if (isSupportCommunication(statement)) return problemOfACommunication(form, metadata);
  if (!form.counterpartyName) return 'common:statements.validation.counterparty';
  const ofItsOwn = isSupportStatementOtherCounterparty(form.counterpartyName);

  const underlay = ofItsOwn ? problemOfADocumentOfItsOwn(form) : supportStatementUnderlayProblem(form);
  if (underlay) return underlay;

  if (form.outcome && form.status !== SupportStatementStatus.COMPLETED) {
    return 'common:statements.validation.outcome_needs_completed';
  }

  const sent = !ofItsOwn && hasLeftTheUnit(form) ? problemOfASentStatement(form, statement) : undefined;
  if (sent) return sent;

  if (form.status !== SupportStatementStatus.COMPLETED) return undefined;
  return problemOfAnAnsweredStatement(form, statement, metadata);
};

/** What a statement of this namespace is: a referral to an authority. */
export const SUPPORT_STATEMENT_TYPE = 'REFERRAL';

/**
 * A communication with the permit holder before a decision goes against them. It is a statement rather than a
 * message alone, so that it stands among the errand's statements, carries a deadline of its own and gives the
 * decision's justification something to point at. The type is free text in the service, so it needs no metadata.
 */
export const SUPPORT_COMMUNICATION_TYPE = 'COMMUNICATION';

export const isSupportCommunication = (statement: Pick<Statement, 'type'>): boolean =>
  statement.type === SUPPORT_COMMUNICATION_TYPE;

/**
 * Whether the communication is done with, read off the statement as it is saved. The form's own status turns
 * COMPLETED the moment an outcome is picked, so reading that would lock the outcome and the response date
 * before the handler has filled them in.
 */
export const supportCommunicationIsSettled = (statement: Pick<Statement, 'status'>): boolean =>
  statement.status === SupportStatementStatus.COMPLETED || statement.status === SupportStatementStatus.CANCELLED;

export interface SupportStatementFields {
  type?: string;
  counterpartyName?: string;
  counterpartyReference?: string;
  title?: string;
  question?: string;
  description?: string;
  responseText?: string;
  dueAt?: string;
  sentAt?: string;
  respondedAt?: string;
  outcome?: string;
  status?: SupportStatementStatusName;
}

export type NewSupportStatement = Omit<SupportStatementFields, 'status'>;

const statementsUrl = (errandId: string, municipalityId: string) => `supportstatements/${municipalityId}/${errandId}`;

export const getSupportStatements = (errandId: string, municipalityId: string): Promise<Statement[]> =>
  apiService
    .get<Statement[]>(statementsUrl(errandId, municipalityId))
    .then((res) => res.data ?? [])
    .catch((e) => {
      console.error('Something went wrong when fetching the statements');
      throw e;
    });

export const createSupportStatement = (
  errandId: string,
  municipalityId: string,
  fields: NewSupportStatement
): Promise<Statement> =>
  apiService
    .post<Statement, NewSupportStatement>(statementsUrl(errandId, municipalityId), fields)
    .then((res) => res.data)
    .catch((e) => {
      console.error('Something went wrong when starting the statement');
      throw e;
    });

export const updateSupportStatement = (
  errandId: string,
  municipalityId: string,
  statementId: string,
  fields: SupportStatementFields
): Promise<Statement> =>
  apiService
    .patch<Statement, SupportStatementFields>(`${statementsUrl(errandId, municipalityId)}/${statementId}`, fields)
    .then((res) => res.data)
    .catch((e) => {
      console.error('Something went wrong when saving the statement');
      throw e;
    });

export const deleteSupportStatement = (errandId: string, municipalityId: string, statementId: string): Promise<void> =>
  apiService
    .deleteRequest<void>(`${statementsUrl(errandId, municipalityId)}/${statementId}`)
    .then(() => undefined)
    .catch((e: unknown) => {
      console.error('Something went wrong when removing the statement');
      throw e;
    });

export const uploadSupportStatementAttachment = (
  errandId: string,
  municipalityId: string,
  statementId: string,
  file: File,
  purpose: string
): Promise<Statement> => {
  const form = new FormData();
  form.append('files', file);
  form.append('purpose', purpose);

  return apiService
    .post<Statement, FormData>(`${statementsUrl(errandId, municipalityId)}/${statementId}/attachments`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    .then((res) => res.data)
    .catch((e) => {
      console.error('Something went wrong when uploading the attachment');
      throw e;
    });
};

export const selectableSupportStatementOutcomes = (metadata: SupportMetadata | undefined): StatementOutcome[] =>
  [...(metadata?.statementOutcomes ?? [])]
    .filter((outcome) => !outcome.deprecated)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

const outcomeMeansResponded = (outcome: string | undefined, metadata: SupportMetadata | undefined): boolean =>
  selectableSupportStatementOutcomes(metadata).find((candidate) => candidate.name === outcome)?.responded === true;

export const attachmentsOfKind = (
  statement: Statement | undefined,
  kind: SupportStatementAttachmentKindName
): ErrandAttachment[] =>
  (statement?.attachments ?? []).filter((attachment) => kindOfPurpose(attachment.purpose?.name) === kind);

export const renderSupportStatementPdf = (identifier: string, parameters: Record<string, unknown>): Promise<string> =>
  renderTemplatePdf(identifier, parameters as { [key: string]: string | Object });

/**
 * Numbers a filename the errand already holds, the way a file system would ("Remiss.pdf" becomes
 * "Remiss (2).pdf"), so two referrals never share a name among the attachments.
 */
export const unusedFilename = (filename: string, taken: string[]): string => {
  const used = new Set(taken.map((name) => name.toLowerCase()));
  if (!used.has(filename.toLowerCase())) return filename;

  const dot = filename.lastIndexOf('.');
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const extension = dot > 0 ? filename.slice(dot) : '';
  const numbered = (number: number) => `${stem} (${number})${extension}`;

  let number = 2;
  while (used.has(numbered(number).toLowerCase())) number += 1;
  return numbered(number);
};

export const pdfFileFromBase64 = (base64: string, filename: string): File => {
  const binary = window.atob(base64);
  const bytes = Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0);
  return new File([bytes], filename, { type: 'application/pdf' });
};
