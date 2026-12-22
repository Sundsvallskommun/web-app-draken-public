'use client';

import { renderTemplatePdf } from '@common/services/template-render-service';
import { useSnackbar } from '@sk-web-gui/react';
import { useConfigStore, useMetadataStore, useSupportStore, useUserStore } from '@stores/index';
import { saveSupportAttachments } from '@supportmanagement/services/support-attachment-service';
import {
  type CertificateDecision,
  decisionDocumentFileName,
  decisionDocumentMunicipalityId,
  decisionDocumentTemplate,
  type DecisionOrigin,
  type DecisionParameterInput,
  decisionSchema,
  savedDecisionOrigin,
  toDecisionDocumentParameters,
  toDecisionJson,
} from '@supportmanagement/services/support-decision-parameters-service';
import type { DecisionPremisesToState } from '@supportmanagement/services/support-decision-premises-service';
import { hasInvalidServingHours } from '@supportmanagement/services/support-decision-scope-service';
import {
  ACTION_ERRAND_PERMIT_TYPE,
  createSupportDecision,
  decisionClosesAnInspection,
  decisionTermTexts,
  getSupportDecisions,
  isSupportDecisionLockedError,
  isSupportDecisionRejectedError,
  outcomeForTerms,
  outcomeLabel,
  saveSupportDecisionJsonParameter,
  type SupportDecision,
  type SupportDecisionInput,
  supportDecisionOutcomesOf,
  supportDecisionWithoutBlanks,
  updateSupportDecision,
} from '@supportmanagement/services/support-decision-service';
import { getLabelType, type SupportErrand } from '@supportmanagement/services/support-errand-service';
import type { FormValue } from '@supportmanagement/services/support-form-value-service';
import { sameJson, schemaIdToWrite } from '@supportmanagement/services/support-json-parameter-service';
import { pdfFileFromBase64 } from '@supportmanagement/services/support-statement-service';
import dayjs from 'dayjs';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { DecisionPermit } from './decision-permit';
import type { DecisionFormValues } from './use-decision-form';

interface DecisionSaveInput {
  decision: SupportDecision | undefined;
  values: DecisionFormValues;
  /** True while the form holds anything the saved decision does not, so that there is something to write. */
  unsaved: boolean;
  editable: boolean;
  permit: DecisionPermit;
  /** The premises the handler has settled on, written in the decision for the process to read. */
  premisesToSend: DecisionPremisesToState | undefined;
  /** The answers filed under the errand type's schema, which several parameters are read off. */
  applicationForm: FormValue | undefined;
  /** What an action errand decides on, read when the decision is written and then frozen in its JSON. */
  origin?: DecisionOrigin;
  onSaved: (decisions: SupportDecision[]) => void;
}

export interface DecisionSave {
  /** The document the decision renders, which is the one filed on the errand once it is concluded. */
  documentTemplate: string | undefined;
  /** What the preview renders, which is what the document will be given. */
  documentParameters: Record<string, string | string[]>;
  /** Which municipality's copy of the document to render; undefined for a document that has only one. */
  documentMunicipalityId: string | undefined;
}

/** The decision's own fields as they are saved, in the shape a write of them takes, so the two can be compared. */
const decisionFieldsAsSaved = (saved: SupportDecision | undefined): SupportDecisionInput =>
  supportDecisionWithoutBlanks({
    outcome: saved?.outcome ?? '',
    type: saved?.type ?? '',
    title: saved?.title,
    decidedByRole: saved?.decidedByRole,
    legalBasis: saved?.legalBasis,
    delegationReference: saved?.delegationReference,
    justification: saved?.justification,
    validFrom: saved?.validFrom,
    validTo: saved?.validTo,
    terms: decisionTermTexts(saved),
  });

/**
 * Writing the decision: its own fields first, then what it says of the permit as its JSON parameter,
 * the premises and the restaurant number choice included, which the process reads to issue the
 * permit. Spara ärende in the sidebar is what saves the tab, so the save is registered as the tab's
 * saver instead of sitting behind a button of its own.
 */
export const useDecisionSave = ({
  decision,
  values,
  unsaved,
  editable,
  permit,
  premisesToSend,
  applicationForm,
  origin,
  onSaved,
}: DecisionSaveInput): DecisionSave => {
  const { t } = useTranslation();
  const municipalityId = useConfigStore((s) => s.municipalityId);
  const supportErrand = useSupportStore((s) => s.supportErrand);
  const setTabSaver = useSupportStore((s) => s.setTabSaver);
  const setDecisionJsonWriter = useSupportStore((s) => s.setDecisionJsonWriter);
  const setDecisionDocumentFiler = useSupportStore((s) => s.setDecisionDocumentFiler);
  const supportAttachments = useSupportStore((s) => s.supportAttachments);
  const registeredOutcomes = useMetadataStore((s) => s.supportMetadata)?.decisionOutcomes ?? [];
  const outcomes = supportDecisionOutcomesOf(registeredOutcomes, permit.type, permit.processKey);
  const user = useUserStore((s) => s.user);
  const toastMessage = useSnackbar();
  // Survives a failed JSON write, so that saving again updates the new decision instead of creating another.
  const createdId = useRef<string>(undefined);
  const saveLatest = useRef<() => Promise<boolean>>(undefined);
  const unsavedLatest = useRef(unsaved);
  const saveInFlight = useRef<Promise<boolean>>(undefined);
  const startSave = useCallback((): Promise<boolean> => {
    const running = (saveLatest.current?.() ?? Promise.resolve(true)).finally(() => {
      saveInFlight.current = undefined;
    });
    saveInFlight.current = running;
    return running;
  }, []);
  /**
   * Two writes of the same decision at once make the service refuse the second one, since each is given the
   * version that was read for it. A save that arrives while one is out therefore waits for it, and then writes
   * what the handler has changed since, which the write that was already out could not carry.
   */
  const saver = useCallback(async (): Promise<boolean> => {
    const running = saveInFlight.current;
    if (!running) return startSave();

    const settled = await running;
    if (!unsavedLatest.current) return settled;
    return saveInFlight.current ?? startSave();
  }, [startSave]);
  const writeJsonLatest = useRef<(decisionId: string) => Promise<SupportDecision | undefined>>(undefined);
  const fileDocumentLatest = useRef<() => Promise<unknown>>(undefined);
  const documentFiler = useCallback(() => fileDocumentLatest.current?.() ?? Promise.resolve(undefined), []);
  const jsonWriter = useCallback(
    (decisionId: string) => writeJsonLatest.current?.(decisionId) ?? Promise.resolve(undefined),
    []
  );

  const writtenTerms = values.terms.map((term) => term.trim()).filter(Boolean);
  const writtenOrigin = savedDecisionOrigin(decision);
  const documentIsFiledFromHere = permit.type === ACTION_ERRAND_PERMIT_TYPE;
  /**
   * A tillsyn is closed by its outcome alone. It grants no permit, so there is nothing for a permit schema to
   * hold, and the outcomes it is closed with are not among the ones those schemas allow.
   */
  const decisionCarriesPermitJson = !decisionClosesAnInspection(permit.type);

  const parameterInput = (errand: SupportErrand): DecisionParameterInput => ({
    errand,
    errandType: permit.errandType,
    form: applicationForm,
    premises: premisesToSend,
    scope: values.scope,
    servingAreaDescription: values.servingAreaDescription,
    attachments: supportAttachments,
    executionDate: values.executionDate,
    premisesPhoneNumber: values.premisesPhoneNumber,
    externalCaseRegistrationNumber: values.externalCaseRegistrationNumber,
    origin: {
      inspectionDate: origin?.inspectionDate || writtenOrigin.inspectionDate,
      inspectionCaseNumber: origin?.inspectionCaseNumber || writtenOrigin.inspectionCaseNumber,
      permitType: values.permitType,
      permitCaseNumber: values.permitCaseNumber,
      premisesName: origin?.premisesName || writtenOrigin.premisesName,
    },
    user,
    today: dayjs().format('YYYY-MM-DD'),
  });

  /** What the document says about the decision, outcome and all, whether previewed or filed. */
  const outcome = outcomeForTerms(values.outcome, writtenTerms, outcomes);
  const certificateDecision: CertificateDecision = {
    outcome,
    decisionText: outcomeLabel(outcomes, outcome),
    decisionMaker: values.decidedByRole,
    validFrom: values.validFrom,
    legalBasis: values.legalBasis,
    justification: values.justification,
    clauses: values.clauses,
    delegation: values.delegationReference,
    outcomeHeading: outcomeLabel(outcomes, outcome),
    outcomeText: values.outcomeText,
    justificationDeficiencies: values.justificationDeficiencies,
    justificationStatement: values.justificationStatement,
    justificationOutcome: values.justificationOutcome,
    terms: writtenTerms,
  };

  const documentTemplate = decisionDocumentTemplate(permit.type, outcome);
  const documentMunicipalityId = decisionDocumentMunicipalityId(permit.type, supportErrand);
  const documentParameters = supportErrand
    ? toDecisionDocumentParameters(permit.type, parameterInput(supportErrand), certificateDecision)
    : {};

  // The JSON copies errand data, so it is rebuilt from the errand as it is now on every write.
  const writeDecisionJson = async (decisionId: string): Promise<SupportDecision | undefined> => {
    if (!supportErrand?.id || !decisionCarriesPermitJson) return undefined;

    const schema = decisionSchema(permit.type);
    return saveSupportDecisionJsonParameter(supportErrand.id, municipalityId, decisionId, schema.name, {
      schemaId: await schemaIdToWrite(
        municipalityId,
        schema.name,
        decision?.id === decisionId ? decision.jsonParameters : undefined
      ),
      value: toDecisionJson(permit.type, parameterInput(supportErrand), certificateDecision),
    });
  };

  /**
   * The decision document as the errand stands when the decision is concluded, filed among its attachments. The
   * parameters are the ones the preview rendered, so what is filed is what the handler saw. Only an action
   * errand's letter is filed here; a permit's certificate is the one the process issues and sends.
   */
  const fileDecisionDocument = async (): Promise<unknown> => {
    if (!supportErrand?.id || !documentTemplate || !documentIsFiledFromHere) return undefined;

    const pdf = await renderTemplatePdf(documentTemplate, documentParameters);
    const file = pdfFileFromBase64(pdf, decisionDocumentFileName(supportErrand.errandNumber));
    return saveSupportAttachments(supportErrand.id, municipalityId, [{ file: [file] as unknown as File }]);
  };

  const tell = (message: string, status: 'success' | 'error') =>
    toastMessage({ position: 'bottom', closeable: false, message, status });

  const saveErrorKey = (error: unknown, decisionWasSaved: boolean): string => {
    if (isSupportDecisionLockedError(error)) return 'common:decision.locked_error';
    if (!decisionWasSaved) return 'common:decision.save_error';
    return isSupportDecisionRejectedError(error)
      ? 'common:decision.permit_json_rejected'
      : 'common:decision.permit_json_save_error';
  };

  /**
   * The decision resource, written only where a field of its own differs. What the permit says lives in the JSON
   * parameter beside it, and writing the resource with nothing to change still spends the version the service
   * locks on, which answers 412 to whatever write of the same decision is next in line. The comparison is against
   * what a write would send, so a field the form does not hold, such as the title the errand's label gives it, is
   * part of the answer.
   */
  const writeDecisionFields = async (
    errandId: string,
    existingId: string | undefined,
    fields: SupportDecisionInput
  ): Promise<SupportDecision> => {
    if (!existingId) return createSupportDecision(errandId, municipalityId, fields);
    if (decision && sameJson(fields, decisionFieldsAsSaved(decision))) return decision;
    return updateSupportDecision(errandId, municipalityId, existingId, fields);
  };

  // A draft is saved however incomplete; what the permit needs is checked when the decision is concluded.
  const save = async (): Promise<boolean> => {
    if (!supportErrand?.id || !editable || !unsaved) return true;

    if (hasInvalidServingHours(values.scope)) {
      tell(t('common:decision.scope.serving_hours.half_filled'), 'error');
      return false;
    }

    // The service cannot create a decision without an outcome; until then the fields stay in the form.
    if (!decision?.id && !outcome) return true;

    const permitName = getLabelType(supportErrand)?.displayName;
    const written = supportDecisionWithoutBlanks({
      outcome,
      type: permit.type,
      title: permitName ? t('common:decision.title_for', { permit: permitName.toLocaleLowerCase('sv-SE') }) : undefined,
      decidedByRole: values.decidedByRole,
      legalBasis: values.legalBasis,
      delegationReference: values.delegationReference,
      justification: values.justification,
      validFrom: values.validFrom,
      validTo: values.validTo,
      terms: writtenTerms,
    });
    let saved: SupportDecision | undefined;
    try {
      saved = await writeDecisionFields(supportErrand.id, decision?.id ?? createdId.current, written);
      createdId.current = saved.id;
      const withJson = await writeDecisionJson(saved.id ?? '');

      onSaved(withJson ? [withJson] : [saved]);
      tell(t('common:decision.saved'), 'success');
      return true;
    } catch (error) {
      if (isSupportDecisionLockedError(error)) {
        const inHand = await getSupportDecisions(supportErrand.id, municipalityId).catch(() => undefined);
        if (inHand) onSaved(inHand);
      }

      tell(t(saveErrorKey(error, !!saved)), 'error');
      return false;
    }
  };

  // The saver is registered once; the refs keep it pointing at the fields of the latest render.
  useEffect(() => {
    saveLatest.current = save;
    unsavedLatest.current = unsaved;
    writeJsonLatest.current = writeDecisionJson;
    fileDocumentLatest.current = fileDecisionDocument;
  });

  useEffect(() => {
    setTabSaver('decision', saver);
    return () => setTabSaver('decision', undefined);
  }, [saver, setTabSaver]);

  useEffect(() => {
    setDecisionJsonWriter(jsonWriter);
    return () => setDecisionJsonWriter(undefined);
  }, [jsonWriter, setDecisionJsonWriter]);

  useEffect(() => {
    setDecisionDocumentFiler(documentFiler);
    return () => setDecisionDocumentFiler(undefined);
  }, [documentFiler, setDecisionDocumentFiler]);

  return { documentTemplate, documentParameters, documentMunicipalityId };
};
