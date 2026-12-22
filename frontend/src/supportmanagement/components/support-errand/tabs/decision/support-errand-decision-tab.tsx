import { TemplatePdfPreview } from '@common/components/template-preview/template-pdf-preview.component';
import { appConfig } from '@config/appconfig';
import { Divider, Spinner } from '@sk-web-gui/react';
import { useConfigStore, useMetadataStore, useSupportStore, useUserStore } from '@stores/index';
import { DecisionPremises } from '@supportmanagement/components/premises/decision-premises.component';
import { useDecisionPremises } from '@supportmanagement/components/premises/use-decision-premises';
import {
  getSupportActionErrandOrigin,
  inspectionErrandIdOf,
} from '@supportmanagement/services/support-action-errand-service';
import { getDecisionBasisForm } from '@supportmanagement/services/support-decision-basis-service';
import {
  applicationPremisesPhone,
  type DecisionOrigin,
  decisionRequiresClauses,
  savedDecisionJson,
  savedDecisionSchemaId,
} from '@supportmanagement/services/support-decision-parameters-service';
import {
  type DecisionPremisesAddress,
  premisesAddressFromDecisionJson,
  premisesFromDecisionJson,
} from '@supportmanagement/services/support-decision-premises-service';
import {
  resolveScope,
  scopeFromDecision,
  scopeFromForm,
  servingHoursSlotsFor,
} from '@supportmanagement/services/support-decision-scope-service';
import {
  ACTION_ERRAND_PERMIT_TYPE,
  decisionClosesAnInspection,
  getSupportDecisions,
  INSPECTION_CLOSED,
  INSPECTION_CLOSED_WITH_DEFICIENCIES,
  isSupportDecisionDraft,
  SUPPORT_DECISION_ROLE_KEYS,
  type SupportDecision,
  supportDecisionOutcomesOf,
} from '@supportmanagement/services/support-decision-service';
import {
  EXTERNAL_CASE_REGISTRATION_NUMBER_KEY,
  getErrandParameterValue,
  requiresExternalCaseRegistrationNumber,
} from '@supportmanagement/services/support-errand-service';
import {
  getSupportInvestigation,
  type SupportInvestigation,
} from '@supportmanagement/services/support-investigation-service';
import { getPremisesAddress, hasServingPremises } from '@supportmanagement/services/support-premises-address-service';
import { FC, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DecisionCard } from './decision-card.component';
import { DecisionFields, DecisionOutcomeField } from './decision-fields.component';
import { decisionPermit } from './decision-permit';
import { decisionPrefillOf } from './decision-prefill';
import { DecisionBeveragesField, DecisionServingHoursFields } from './decision-scope-fields.component';
import { DecisionServingPremises } from './decision-serving-premises.component';
import { DecisionSummary } from './decision-summary.component';
import { SupportErrandDecisionBasis } from './support-errand-decision-basis.component';
import { useDecisionForm } from './use-decision-form';
import { useDecisionSave } from './use-decision-save';
import { usePremisesText } from './use-premises-text';

const INSPECTION_INTRO_OF_OUTCOME: Record<string, string> = {
  [INSPECTION_CLOSED]: 'common:decision.inspection.no_action_errand',
  [INSPECTION_CLOSED_WITH_DEFICIENCIES]: 'common:decision.inspection.action_errand',
};

const inspectionIntroOf = (outcome: string | undefined): string =>
  INSPECTION_INTRO_OF_OUTCOME[outcome ?? ''] ?? 'common:decision.inspection.outcome_decides';

export const SupportErrandDecisionTab: FC<{
  setUnsaved: (unsaved: boolean) => void;
  setHasContent: (hasContent: boolean) => void;
  writable: boolean;
}> = ({ setUnsaved, setHasContent, writable }) => {
  const { t } = useTranslation();
  const municipalityId = useConfigStore((s) => s.municipalityId);
  const supportErrand = useSupportStore((s) => s.supportErrand);
  const supportMetadata = useMetadataStore((s) => s.supportMetadata);
  const canEdit = useUserStore((s) => s.user.permissions.canEditSupportManagement);
  const isActive = useSupportStore((s) => s.activeTabKey) === 'decision';

  const [decisions, setDecisions] = useState<SupportDecision[]>([]);
  const [investigation, setInvestigation] = useState<SupportInvestigation>();
  const [origin, setOrigin] = useState<DecisionOrigin>();
  /** The premises of the permit an action errand answers; it has no application of its own to read them from. */
  const [permitPremises, setPermitPremises] = useState<DecisionPremisesAddress>();
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  // The premises lookup costs a request, so it waits until the tab has been opened once.
  const [opened, setOpened] = useState(isActive);
  if (isActive && !opened) setOpened(true);

  const permit = useMemo(() => decisionPermit(supportErrand), [supportErrand]);
  const outcomes = useMemo(
    () => supportDecisionOutcomesOf(supportMetadata?.decisionOutcomes ?? [], permit.type, permit.processKey),
    [supportMetadata?.decisionOutcomes, permit.type, permit.processKey]
  );
  // A tillsyn is closed rather than decided: no basis, no document and none of the fields a permit asks for.
  const closesAnInspection = decisionClosesAnInspection(permit.type);
  // An action errand decides on a permit already granted and assigns no restaurant number, so there is nothing for
  // the handler to pick: its decision states the premises of the permit it answers, read from that errand.
  const assignsARestaurantNumber = permit.type !== ACTION_ERRAND_PERMIT_TYPE && !closesAnInspection;
  const handlesPremises =
    appConfig.features.useLicensedBusiness && hasServingPremises(supportErrand) && assignsARestaurantNumber;

  const premises = useMemo(
    () => getPremisesAddress(supportErrand, supportMetadata?.namespace),
    [supportErrand, supportMetadata?.namespace]
  );
  const decision = decisions[0];
  const decisionJson = useMemo(() => savedDecisionJson(decision), [decision]);
  const savedPremises = useMemo(() => premisesFromDecisionJson(decisionJson), [decisionJson]);
  const decisionPremisesState = useDecisionPremises(
    handlesPremises && opened ? municipalityId : undefined,
    premises,
    savedPremises
  );
  const chosenPremises = assignsARestaurantNumber ? decisionPremisesState.decided ?? savedPremises : undefined;
  const premisesToSend = assignsARestaurantNumber ? chosenPremises : permitPremises;
  const premisesText = usePremisesText();

  const applicationForm = useMemo(
    () => getDecisionBasisForm(supportErrand, supportMetadata?.namespace)?.value,
    [supportErrand, supportMetadata?.namespace]
  );
  const servingHoursSlots = useMemo(
    () => servingHoursSlotsFor(permit.errandType, applicationForm),
    [permit.errandType, applicationForm]
  );

  useEffect(() => {
    if (!supportErrand?.id) return;
    // The errand can change under a request in flight; only the latest one is allowed to answer.
    let current = true;
    Promise.all([
      getSupportDecisions(supportErrand.id, municipalityId),
      // Only the prefill depends on it, so a failed read leaves the field empty rather than the tab broken.
      getSupportInvestigation(supportErrand.id, municipalityId).catch(() => undefined),
    ])
      .then(([result, investigation]) => {
        if (!current) return;
        setDecisions(result);
        setInvestigation(investigation);
        setIsLoading(false);
      })
      .catch(() => {
        if (!current) return;
        setError(true);
        setIsLoading(false);
      });
    return () => {
      current = false;
    };
  }, [supportErrand?.id, municipalityId, supportErrand?.process?.currentActivityId]);

  const editable = writable && (!decision || isSupportDecisionDraft(decision));

  // The saved decision where it has a key, the application elsewhere; the fields start from this.
  const scopeAsSaved = useMemo(
    () =>
      resolveScope(
        scopeFromDecision(decisionJson),
        scopeFromForm(applicationForm, permit.errandType, servingHoursSlots),
        servingHoursSlots
      ),
    [decisionJson, servingHoursSlots, applicationForm, permit.errandType]
  );

  // What the decision says of the inspection and the permit is read now and frozen in the decision's own JSON,
  // so the document shows what was true the day it was decided.
  const inspectionErrandId = supportErrand ? inspectionErrandIdOf(supportErrand) : undefined;

  useEffect(() => {
    if (!inspectionErrandId || !opened) return undefined;
    let current = true;

    void getSupportActionErrandOrigin(municipalityId, inspectionErrandId).then((read) => {
      if (!current) return;
      setOrigin({
        inspectionDate: read.inspectionDate,
        inspectionCaseNumber: read.inspectionErrandNumber,
        permitType: read.permitType,
        permitCaseNumber: read.permitErrandNumber,
        premisesName: read.premisesName,
      });
      setPermitPremises(read.premisesAddress);
    });

    return () => {
      current = false;
    };
  }, [inspectionErrandId, municipalityId, opened]);

  const prefill = useMemo(
    () => decisionPrefillOf(investigation, origin, outcomes, permit.type),
    [investigation, origin, outcomes, permit.type]
  );

  const form = useDecisionForm({
    decision,
    editable,
    // A decision that assigns no restaurant number keeps the address alone, so that is what a save of it settles
    // and all there is to read back; comparing the choice as well would say it was unsaved however often it was saved.
    savedPremises: assignsARestaurantNumber ? savedPremises : premisesAddressFromDecisionJson(decisionJson),
    premisesToSend,
    applicationPremisesPhone: applicationPremisesPhone(applicationForm),
    prefill,
    scopeAsSaved,
    defaultRole: t(SUPPORT_DECISION_ROLE_KEYS[0]),
    errandCaseRegistrationNumber: getErrandParameterValue(
      supportErrand?.parameters,
      EXTERNAL_CASE_REGISTRATION_NUMBER_KEY
    ).trim(),
  });

  const { documentTemplate, documentParameters, documentMunicipalityId } = useDecisionSave({
    decision,
    values: form.values,
    unsaved: form.unsaved,
    editable,
    permit,
    premisesToSend,
    applicationForm,
    origin,
    onSaved: setDecisions,
  });

  useEffect(() => {
    setUnsaved(form.unsaved);
  }, [form.unsaved, setUnsaved]);

  useEffect(() => {
    setHasContent(decisions.length > 0);
  }, [decisions, setHasContent]);

  const premisesReadOnly = !canEdit || isLoading || error || !editable;

  return (
    <div className="pt-xl pb-16 px-40 flex flex-col gap-24">
      {supportErrand && !closesAnInspection ? (
        <>
          <SupportErrandDecisionBasis
            supportErrand={supportErrand}
            supportMetadata={supportMetadata}
            permitPremises={{ name: origin?.premisesName, address: permitPremises }}
            premisesHandling={
              handlesPremises ? (
                <DecisionPremises state={decisionPremisesState} readOnly={premisesReadOnly} />
              ) : undefined
            }
            servingPremisesHandling={
              permit.serving ? <DecisionServingPremises form={form} disabled={premisesReadOnly} /> : undefined
            }
            servingHoursHandling={
              servingHoursSlots.length ? (
                <DecisionServingHoursFields
                  slots={servingHoursSlots}
                  value={form.values.scope.servingHours}
                  onChange={(slot, range) =>
                    form.set('scope', {
                      ...form.values.scope,
                      servingHours: { ...form.values.scope.servingHours, [slot]: range },
                    })
                  }
                  disabled={premisesReadOnly}
                />
              ) : undefined
            }
            servingHandling={
              permit.serving ? (
                <DecisionBeveragesField
                  onChangeBeverages={(beverages) => form.set('scope', { ...form.values.scope, beverages })}
                  beveragesValue={form.values.scope.beverages}
                  onChangeCategoryCode={(categoryCode) => form.set('scope', { ...form.values.scope, categoryCode })}
                  categoryCodeValue={form.values.scope.categoryCode}
                  disabled={premisesReadOnly}
                  municipalityId={municipalityId}
                  jsonParameterSchemaId={savedDecisionSchemaId(decision)}
                />
              ) : undefined
            }
          />
          <Divider />
        </>
      ) : null}

      <div>
        <h2 className="text-h2-md mb-8">{t('common:decision.heading')}</h2>
        {!isLoading && !error && editable ? (
          <>
            <p className="m-0 text-dark-secondary">
              {t(closesAnInspection ? inspectionIntroOf(form.values.outcome) : 'common:decision.intro')}
            </p>
            <p className="m-0 text-dark-secondary">
              {t(closesAnInspection ? 'common:decision.inspection.my_pages' : 'common:decision.required_hint')}
            </p>
          </>
        ) : null}
      </div>

      {isLoading ? <Spinner size={3} aria-label={t('common:decision.loading')} /> : null}
      {error ? <p>{t('common:decision.error')}</p> : null}

      {!isLoading && !error && decision && !editable ? (
        <DecisionCard>
          <DecisionSummary decision={decision} outcomes={outcomes} premises={savedPremises} />
        </DecisionCard>
      ) : null}

      {!isLoading && !error && !decision && !writable ? (
        <p className="m-0">{t('common:decision.step_passed')}</p>
      ) : null}

      {!isLoading && !error && editable ? (
        <div className="flex flex-col gap-16">
          {closesAnInspection ? (
            <DecisionOutcomeField form={form} outcomes={outcomes} disabled={!canEdit} />
          ) : (
            <DecisionFields
              form={form}
              outcomes={outcomes}
              printed={!!permit.certificate}
              clausesRequired={decisionRequiresClauses(permit.type, form.values.outcome)}
              permitType={permit.type}
              disabled={!canEdit}
              caseNumberFromErrand={requiresExternalCaseRegistrationNumber(supportErrand?.parameters)}
            />
          )}

          {supportErrand && !closesAnInspection ? (
            <TemplatePdfPreview
              watermarked
              title={t('common:decision.preview')}
              identifier={documentTemplate}
              parameters={documentParameters}
              municipalityId={documentMunicipalityId}
            />
          ) : null}

          {handlesPremises ? (
            <p className="text-small text-dark-secondary m-0" data-cy="decision-premises-to-send">
              {chosenPremises
                ? t('common:decision.premises.sent', { premises: premisesText(chosenPremises) })
                : t('common:decision.premises.not_chosen')}
            </p>
          ) : null}

          {!decision?.id && !form.values.outcome ? (
            <p className="text-small text-dark-secondary m-0" data-cy="decision-awaits-outcome">
              {t('common:decision.awaits_outcome')}
            </p>
          ) : null}

          {form.unsaved ? (
            <p className="text-small text-dark-secondary m-0" data-cy="decision-unsaved">
              {t('common:decision.unsaved_hint')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
