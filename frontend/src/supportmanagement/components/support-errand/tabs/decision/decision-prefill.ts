import type { DecisionOutcome } from '@common/data-contracts/supportmanagement/data-contracts';
import type { DecisionOrigin } from '@supportmanagement/services/support-decision-parameters-service';
import {
  ACTION_ERRAND_PERMIT_TYPE,
  decisionClosesAnInspection,
  INSPECTION_CLOSED,
  INSPECTION_CLOSED_WITH_DEFICIENCIES,
  outcomeWithoutConditions,
  selectableSupportDecisionOutcomes,
} from '@supportmanagement/services/support-decision-service';
import { inspectionProtocolSummary } from '@supportmanagement/services/support-inspection-protocol-service';
import { typedLinesOf } from '@supportmanagement/services/support-investigation-basis-service';
import { sectionKeyOf } from '@supportmanagement/services/support-investigation-sections';
import type { SupportInvestigation } from '@supportmanagement/services/support-investigation-service';

import { type DecisionPrefill, NO_DECISION_PREFILL } from './use-decision-form';

const NEW_LINE = '\n';

/**
 * Which examination each paragraph of the decision starts from. The action errand examines the faults, what the
 * permit holder has said about them and what follows, which is what the decision has to justify.
 */
const SECTION_OF_PARAGRAPH: Record<
  'justificationDeficiencies' | 'justificationStatement' | 'justificationOutcome',
  string
> = {
  justificationDeficiencies: 'established_faults',
  justificationStatement: 'permit_holder_statement',
  justificationOutcome: 'assessment',
};

/** The text of the examination as the handler wrote it, without the editor's markup. */
const examinationText = (investigation: SupportInvestigation | undefined, sectionKey: string): string => {
  const section = (investigation?.sections ?? []).find((candidate) => sectionKeyOf(candidate) === sectionKey);
  return typedLinesOf(section?.text).join(NEW_LINE);
};

/** An outcome the decision does not offer is no outcome: the handler is left to pick one that it does. */
const offeredOutcome = (candidate: string, outcomes: DecisionOutcome[]): string =>
  selectableSupportDecisionOutcomes(outcomes).some((outcome) => outcome.name === candidate) ? candidate : '';

/**
 * The outcome the investigation recommends, on an action errand and only where the decision offers it as a choice.
 * An investigation recommending something the decision cannot be given leaves the choice to the handler instead of
 * showing a value the list does not hold. A permit decision picks its own outcome, as it has always done.
 */
const recommendedOutcome = (
  investigation: SupportInvestigation | undefined,
  outcomes: DecisionOutcome[],
  permitType: string
): string =>
  permitType === ACTION_ERRAND_PERMIT_TYPE
    ? offeredOutcome(outcomeWithoutConditions(investigation?.recommendation ?? ''), outcomes)
    : '';

/** The two the protocol summarizes the visit with, and the two the tillsyn is closed with, are the same two. */
const INSPECTION_OUTCOME_OF_SUMMARY: Record<string, string> = {
  approved: INSPECTION_CLOSED,
  actionRequired: INSPECTION_CLOSED_WITH_DEFICIENCIES,
};

/** How the protocol summarized the visit, offered as the way the tillsyn is closed; the handler decides it. */
const inspectionOutcomeOfTheProtocol = (
  investigation: SupportInvestigation | undefined,
  outcomes: DecisionOutcome[]
): string =>
  offeredOutcome(INSPECTION_OUTCOME_OF_SUMMARY[inspectionProtocolSummary(investigation) ?? ''] ?? '', outcomes);

const prefilledOutcome = (
  investigation: SupportInvestigation | undefined,
  outcomes: DecisionOutcome[],
  permitType: string
): string =>
  decisionClosesAnInspection(permitType)
    ? inspectionOutcomeOfTheProtocol(investigation, outcomes)
    : recommendedOutcome(investigation, outcomes, permitType);

/**
 * What a decision not yet saved starts from: the investigation it rests on, and the permit the inspection names
 * through its relation. An inspection registered by hand names none, and then the handler fills the permit in.
 */
export const decisionPrefillOf = (
  investigation: SupportInvestigation | undefined,
  origin: DecisionOrigin | undefined,
  outcomes: DecisionOutcome[],
  permitType: string
): DecisionPrefill => ({
  ...NO_DECISION_PREFILL,
  outcome: prefilledOutcome(investigation, outcomes, permitType),
  clauses: typedLinesOf(investigation?.summary).join(NEW_LINE),
  justificationDeficiencies: examinationText(investigation, SECTION_OF_PARAGRAPH.justificationDeficiencies),
  justificationStatement: examinationText(investigation, SECTION_OF_PARAGRAPH.justificationStatement),
  justificationOutcome: examinationText(investigation, SECTION_OF_PARAGRAPH.justificationOutcome),
  permitType: origin?.permitType ?? '',
  permitCaseNumber: origin?.permitCaseNumber ?? '',
});
