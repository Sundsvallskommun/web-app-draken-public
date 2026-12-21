import type { DecisionOutcome } from '@common/data-contracts/supportmanagement/data-contracts';
import { Input, Select, Textarea } from '@sk-web-gui/react';
import { decisionIsActionErrandSanction } from '@supportmanagement/services/support-decision-parameters-service';
import {
  selectableSupportDecisionOutcomes,
  SUPPORT_DECISION_DELEGATION_MAX_LENGTH,
  SUPPORT_DECISION_ROLE_KEYS,
} from '@supportmanagement/services/support-decision-service';
import { FC } from 'react';
import { useTranslation } from 'react-i18next';

import { DecisionCard } from './decision-card.component';
import { DecisionField } from './decision-field.component';
import { DecisionTerms } from './decision-terms.component';
import type { DecisionForm } from './use-decision-form';

/** One of the texts an action errand's decision document prints as a paragraph of its own. */
const WrittenField: FC<{
  id: string;
  label: string;
  help: string;
  placeholder: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}> = ({ id, label, help, placeholder, value, disabled, onChange }) => (
  <DecisionCard>
    <DecisionField id={id} label={label} help={help}>
      <Textarea
        className="w-full"
        rows={4}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        data-cy={id}
      />
    </DecisionField>
  </DecisionCard>
);

/** What the errand was decided with, the one field every decision has. */
export const DecisionOutcomeField: FC<{
  form: DecisionForm;
  outcomes: DecisionOutcome[];
  disabled: boolean;
}> = ({ form, outcomes, disabled }) => {
  const { t } = useTranslation();

  return (
    <DecisionCard>
      <DecisionField id="decision-outcome" label={t('common:decision.outcome')} required>
        <Select
          className="w-full max-w-[28rem]"
          value={form.values.outcome}
          onChange={(event) => form.set('outcome', event.target.value)}
          disabled={disabled}
          data-cy="decision-outcome"
        >
          <Select.Option value="" disabled>
            {t('common:decision.outcome_placeholder')}
          </Select.Option>
          {selectableSupportDecisionOutcomes(outcomes).map((option) => (
            <Select.Option key={option.name} value={option.name}>
              {option.displayName || option.name}
            </Select.Option>
          ))}
        </Select>
      </DecisionField>
    </DecisionCard>
  );
};

/** The decision as the handler writes it, one card per group of fields. */
export const DecisionFields: FC<{
  form: DecisionForm;
  outcomes: DecisionOutcome[];
  /** A permit that is printed needs the dates the certificate carries. */
  printed: boolean;
  clausesRequired: boolean;
  /** What the errand decides on; the action errand's sanctions ask for things no other decision does. */
  permitType: string;
  disabled: boolean;
  /** Whether the errand carries a registry number (Timrå) that the decision's number starts from. */
  caseNumberFromErrand: boolean;
}> = ({ form, outcomes, printed, clausesRequired, permitType, disabled, caseNumberFromErrand }) => {
  const { t } = useTranslation();
  const { values, set } = form;
  const sanction = decisionIsActionErrandSanction(permitType, values.outcome);

  return (
    <>
      <DecisionOutcomeField form={form} outcomes={outcomes} disabled={disabled} />

      <DecisionCard>
        <DecisionField
          id="decision-case-number"
          label={t('common:decision.case_number')}
          help={caseNumberFromErrand ? t('common:decision.case_number_help') : undefined}
        >
          <Input
            className="w-full max-w-[28rem]"
            value={values.externalCaseRegistrationNumber}
            onChange={(event) => set('externalCaseRegistrationNumber', event.target.value)}
            disabled={disabled}
            data-cy="decision-case-number"
          />
        </DecisionField>
      </DecisionCard>

      <DecisionCard>
        <DecisionField id="decision-clauses" label={t('common:decision.clauses')} required={clausesRequired}>
          <Textarea
            className="w-full"
            rows={4}
            value={values.clauses}
            placeholder={t('common:decision.clauses_placeholder')}
            onChange={(event) => set('clauses', event.target.value)}
            disabled={disabled}
            data-cy="decision-clauses"
          />
        </DecisionField>
      </DecisionCard>

      {sanction ? null : (
        <DecisionCard>
          <DecisionField
            id="decision-justification"
            label={t('common:decision.justification')}
            help={t('common:decision.justification_help')}
          >
            <Textarea
              className="w-full"
              rows={4}
              value={values.justification}
              placeholder={t('common:decision.justification_placeholder')}
              onChange={(event) => set('justification', event.target.value)}
              disabled={disabled}
              data-cy="decision-justification"
            />
          </DecisionField>
        </DecisionCard>
      )}

      {sanction ? (
        <>
          <DecisionCard>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-16">
              <DecisionField
                id="decision-permit-type"
                label={t('common:decision.permit_type')}
                help={t('common:decision.permit_help')}
              >
                <Input
                  className="w-full"
                  value={values.permitType}
                  onChange={(event) => set('permitType', event.target.value)}
                  disabled={disabled}
                  data-cy="decision-permit-type"
                />
              </DecisionField>

              <DecisionField id="decision-permit-case-number" label={t('common:decision.permit_case_number')}>
                <Input
                  className="w-full"
                  value={values.permitCaseNumber}
                  onChange={(event) => set('permitCaseNumber', event.target.value)}
                  disabled={disabled}
                  data-cy="decision-permit-case-number"
                />
              </DecisionField>
            </div>
          </DecisionCard>

          <WrittenField
            id="decision-justification-deficiencies"
            label={t('common:decision.justification_deficiencies')}
            help={t('common:decision.justification_prefilled')}
            placeholder={t('common:decision.justification_deficiencies_placeholder')}
            value={values.justificationDeficiencies}
            disabled={disabled}
            onChange={(value) => set('justificationDeficiencies', value)}
          />
          <WrittenField
            id="decision-justification-statement"
            label={t('common:decision.justification_statement')}
            help={t('common:decision.justification_prefilled')}
            placeholder={t('common:decision.justification_statement_placeholder')}
            value={values.justificationStatement}
            disabled={disabled}
            onChange={(value) => set('justificationStatement', value)}
          />
          <WrittenField
            id="decision-justification-outcome"
            label={t('common:decision.justification_outcome')}
            help={t('common:decision.justification_prefilled')}
            placeholder={t('common:decision.justification_outcome_placeholder')}
            value={values.justificationOutcome}
            disabled={disabled}
            onChange={(value) => set('justificationOutcome', value)}
          />
          <WrittenField
            id="decision-outcome-text"
            label={t('common:decision.outcome_text')}
            help={t('common:decision.outcome_text_help')}
            placeholder={t('common:decision.outcome_text_placeholder')}
            value={values.outcomeText}
            disabled={disabled}
            onChange={(value) => set('outcomeText', value)}
          />
        </>
      ) : null}

      <DecisionCard>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-16">
          <DecisionField id="decision-valid-from" label={t('common:decision.valid_from')} required={printed}>
            <Input
              type="date"
              className="w-full"
              value={values.validFrom}
              onChange={(event) => set('validFrom', event.target.value)}
              disabled={disabled}
              data-cy="decision-valid-from"
            />
          </DecisionField>

          <DecisionField id="decision-valid-to" label={t('common:decision.valid_to')}>
            <Input
              type="date"
              className="w-full"
              value={values.validTo}
              onChange={(event) => set('validTo', event.target.value)}
              disabled={disabled}
              data-cy="decision-valid-to"
            />
          </DecisionField>

          {printed ? (
            <DecisionField
              id="decision-issued-on"
              label={t('common:decision.issued_on')}
              help={t('common:decision.issued_on_help')}
              required
            >
              <Input
                type="date"
                className="w-full"
                value={values.executionDate}
                onChange={(event) => set('executionDate', event.target.value)}
                disabled={disabled}
                data-cy="decision-issued-on"
              />
            </DecisionField>
          ) : null}
        </div>
      </DecisionCard>

      <DecisionCard>
        <DecisionTerms terms={values.terms} onChange={(terms) => set('terms', terms)} disabled={disabled} />
      </DecisionCard>

      {sanction ? (
        <DecisionCard>
          <DecisionField
            id="decision-delegation"
            label={t('common:decision.delegation')}
            help={t('common:decision.delegation_help')}
          >
            <Input
              className="w-full max-w-[28rem]"
              value={values.delegationReference}
              maxLength={SUPPORT_DECISION_DELEGATION_MAX_LENGTH}
              placeholder={t('common:decision.delegation_placeholder')}
              onChange={(event) => set('delegationReference', event.target.value)}
              disabled={disabled}
              data-cy="decision-delegation"
            />
          </DecisionField>
        </DecisionCard>
      ) : null}

      <DecisionCard>
        <DecisionField id="decision-role" label={t('common:decision.role')} help={t('common:decision.role_help')}>
          <Select
            className="w-full max-w-[28rem]"
            value={values.decidedByRole}
            onChange={(event) => set('decidedByRole', event.target.value)}
            disabled={disabled}
            data-cy="decision-role"
          >
            {SUPPORT_DECISION_ROLE_KEYS.map((key) => (
              <Select.Option key={key} value={t(key)}>
                {t(key)}
              </Select.Option>
            ))}
          </Select>
        </DecisionField>
      </DecisionCard>
    </>
  );
};
