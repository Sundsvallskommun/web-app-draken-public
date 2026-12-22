import type { ErrandProcess, Label } from '@common/data-contracts/supportmanagement/data-contracts';
import { expect, test } from 'vitest';

import type { SupportMetadata } from './support-metadata-service';
import {
  awaitedGateOfStep,
  hasSupportProcessPassedStep,
  hasVisitedSupportProcessStep,
  processFilesADecisionBasis,
  processHasNoInvestigation,
  supportProcessActivityKey,
  supportProcessIsPastReview,
  supportProcessName,
  supportProcessPhaseKey,
  supportProcessShownStepIndex,
  SupportProcessStep,
  supportProcessStepIndex,
  supportProcessStepName,
} from './support-process-service';

const label = (displayName: string, processKey?: string, labels: Label[] = []): Label => ({
  classification: 'CATEGORY',
  resourceName: displayName.toUpperCase(),
  displayName,
  labels,
  attributes: processKey ? [{ key: 'processKey', value: processKey }] : undefined,
});

const metadataWith = (labelStructure: Label[]) => ({ labels: { labelStructure } } as SupportMetadata);

test('a phase is named after the step it is', () => {
  expect(supportProcessActivityKey('investigation_phase')).toBe('common:process.steps.investigation');
});

test('a step the process runs by itself is named after what the process is doing', () => {
  expect(supportProcessActivityKey('external_task_create_asset')).toBe('common:process.activities.create_asset');
  expect(supportProcessActivityKey('external_task_complete_process')).toBe(
    'common:process.activities.complete_process'
  );
});

test('an activity the model has added since is left unnamed rather than shown as its identifier', () => {
  expect(supportProcessActivityKey('external_task_notify_police')).toBeUndefined();
  expect(supportProcessActivityKey(undefined)).toBeUndefined();
});

test('the process is named after the errand type that starts it', () => {
  const metadata = metadataWith([
    label('Etikett-rot', undefined, [label('Alkohol', undefined, [label('Serveringstillstånd', 'alcohol-serving')])]),
  ]);

  expect(supportProcessName('alcohol-serving', metadata)).toBe('Serveringstillstånd');
});

test('errand types sharing a process are named by the one they hang under, not by a variant', () => {
  const metadata = metadataWith([
    label('Alkohol', undefined, [
      label('Serveringstillstånd', 'alcohol-serving', [
        label('Stadigvarande servering', 'alcohol-serving'),
        label('Provsmakning', 'alcohol-serving'),
      ]),
    ]),
  ]);

  expect(supportProcessName('alcohol-serving', metadata)).toBe('Serveringstillstånd');
});

test('a process no errand type starts has no name, and neither has one without metadata', () => {
  const metadata = metadataWith([label('Alkohol', undefined, [label('Serveringstillstånd', 'alcohol-serving')])]);

  expect(supportProcessName('internal-inspection', metadata)).toBe('');
  expect(supportProcessName('alcohol-serving', undefined)).toBe('');
  expect(supportProcessName(undefined, metadata)).toBe('');
});

const standingIn = (currentActivityId: string, processStatus = 'WAITING') =>
  ({ currentActivityId, processStatus } as ErrandProcess);

test('the phase of a process is the step it stands in', () => {
  expect(supportProcessPhaseKey(standingIn('review_phase'))).toBe('common:process.steps.review');
});

test('a step the process runs by itself is shown as the phase it runs in, not as itself', () => {
  expect(supportProcessPhaseKey(standingIn('external_task_create_decision'))).toBe('common:process.steps.decision');
  expect(supportProcessPhaseKey(standingIn('external_task_check_decision'))).toBe('common:process.steps.decision');
  expect(supportProcessPhaseKey(standingIn('external_task_create_asset'))).toBe('common:process.steps.decision');
  expect(supportProcessPhaseKey(standingIn('external_task_complete_process'))).toBe('common:process.steps.closing');
});

test('a cancellation belongs to no phase, and neither does an activity added to the model since', () => {
  expect(supportProcessPhaseKey(standingIn('external_task_cancel_process'))).toBeUndefined();
  expect(supportProcessPhaseKey(standingIn('external_task_notify_police'))).toBeUndefined();
  expect(supportProcessPhaseKey(undefined)).toBeUndefined();
});

test('a finished process is in the last phase, whichever activity it ended on', () => {
  expect(supportProcessPhaseKey(standingIn('external_task_complete_process', 'COMPLETED'))).toBe(
    'common:process.steps.closing'
  );
});

const processAt = (currentActivityId: string, awaitingSignals: string[] = []): ErrandProcess =>
  ({
    processStatus: 'WAITING',
    currentActivityId,
    awaitingSignals: awaitingSignals.map((name) => ({ name })),
  } as ErrandProcess);

test('the activity that tells the applicant the handling has started is named', () => {
  expect(supportProcessActivityKey('external_task_notify_processing_started')).toBe(
    'common:process.activities.notify_processing_started'
  );
});

test('a step the process runs by itself stands in the phase it is taking the errand to', () => {
  expect(supportProcessPhaseKey(processAt('external_task_notify_processing_started'))).toBe(
    'common:process.steps.review'
  );
  expect(supportProcessPhaseKey(processAt('external_task_check_decision'))).toBe('common:process.steps.decision');
  expect(supportProcessPhaseKey(processAt('external_task_complete_process'))).toBe('common:process.steps.closing');
});

test('the indicator stays put while the process runs a step of its own', () => {
  const working = processAt('external_task_notify_processing_started');

  expect(supportProcessShownStepIndex(working)).toBe(supportProcessShownStepIndex(processAt('review_phase')));
  expect(supportProcessShownStepIndex(processAt('investigation_phase'))).toBe(
    supportProcessStepIndex(processAt('investigation_phase'))
  );
});

test('a step the process runs by itself is not a step the handler stands in', () => {
  const creatingTheDecision = processAt('external_task_create_decision');

  expect(supportProcessStepName(creatingTheDecision)).toBeUndefined();
  expect(supportProcessStepIndex(creatingTheDecision)).toBe(-1);
  expect(hasVisitedSupportProcessStep(SupportProcessStep.DECISION, creatingTheDecision, [])).toBe(false);
});

test('the decision phase itself is a step the handler stands in', () => {
  const standingThere = processAt('decision_phase', ['decision_completed']);

  expect(supportProcessStepName(standingThere)).toBe(SupportProcessStep.DECISION);
  expect(hasVisitedSupportProcessStep(SupportProcessStep.DECISION, standingThere, [])).toBe(true);
});

test('an activity the mapping does not know leaves the step unnamed rather than guessed', () => {
  expect(supportProcessStepIndex(processAt('external_task_notify_police'))).toBe(-1);
  expect(supportProcessShownStepIndex(processAt('external_task_notify_police'))).toBe(-1);
  expect(supportProcessStepName(processAt('external_task_notify_police'))).toBeUndefined();
  expect(supportProcessPhaseKey(processAt('external_task_notify_police'))).toBeUndefined();
});

test('a phase offers the gate that leaves it, and never the one that ends the process', () => {
  const offered = awaitedGateOfStep(
    processAt('investigation_phase', ['investigation_completed', 'process_cancelled']),
    SupportProcessStep.INVESTIGATION
  );

  expect(offered?.name).toBe('investigation_completed');
});

test('the decision phase offers nothing to send until a decision is there', () => {
  const beforeTheDecision = processAt('decision_phase', ['process_cancelled']);
  const afterTheDecision = processAt('decision_phase', ['decision_completed', 'process_cancelled']);

  expect(awaitedGateOfStep(beforeTheDecision, SupportProcessStep.DECISION)).toBeUndefined();
  expect(awaitedGateOfStep(afterTheDecision, SupportProcessStep.DECISION)?.name).toBe('decision_completed');
});

test('the review is passed once the process shows a later phase, whether the handler or the process runs it', () => {
  const at = (currentActivityId: string, processStatus = 'WAITING') =>
    ({ processStatus, currentActivityId } as ErrandProcess);

  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, undefined)).toBe(false);
  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('registration_phase'))).toBe(false);
  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('review_phase'))).toBe(false);
  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('investigation_phase'))).toBe(true);
  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('external_task_create_decision'))).toBe(true);
  // The decision basis is written as the investigation phase ends, so the errand stands there while it runs.
  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('external_task_create_decision_basis'))).toBe(true);
  expect(hasSupportProcessPassedStep(SupportProcessStep.INVESTIGATION, at('external_task_create_decision_basis'))).toBe(
    false
  );
  expect(
    hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('external_task_complete_process', 'COMPLETED'))
  ).toBe(true);
  // A cancellation belongs to no phase, so it has passed none.
  expect(hasSupportProcessPassedStep(SupportProcessStep.REVIEW, at('external_task_cancel_process'))).toBe(false);
});

test('an inspection leaves its decision phase by the outcome it was closed with', () => {
  const closingAnInspection = {
    ...processAt('decision_phase', ['inspection_approved', 'action_errand_requested', 'process_cancelled']),
    processKey: 'internal-inspection',
  } as ErrandProcess;
  const gateOf = (outcome?: string) =>
    awaitedGateOfStep(closingAnInspection, SupportProcessStep.DECISION, outcome)?.name;

  expect(gateOf('INSPECTION_CLOSED')).toBe('inspection_approved');
  expect(gateOf('INSPECTION_CLOSED_WITH_DEFICIENCIES')).toBe('action_errand_requested');
  // The protocol's summary says what was seen at the visit and is not an outcome.
  expect(gateOf('approved')).toBeUndefined();
  expect(gateOf('')).toBeUndefined();
  expect(gateOf(undefined)).toBeUndefined();
});

test('an application process files the decision basis, a closure, an action and an inspection file none', () => {
  expect(processFilesADecisionBasis('alcohol-serving')).toBe(true);
  expect(processFilesADecisionBasis('alcohol-serving-change')).toBe(true);
  expect(processFilesADecisionBasis('tobacco-sales')).toBe(true);
  expect(processFilesADecisionBasis('tobacco-sales-change')).toBe(true);
  expect(processFilesADecisionBasis('tobacco-sales-closure')).toBe(false);
  expect(processFilesADecisionBasis('action-errand')).toBe(false);
  expect(processFilesADecisionBasis('internal-inspection')).toBe(false);
  expect(processFilesADecisionBasis(undefined)).toBe(false);
});

test('a notification runs its investigation straight through, an application and an inspection investigate', () => {
  expect(processHasNoInvestigation('low-alcohol-beer-sales')).toBe(true);
  expect(processHasNoInvestigation('low-alcohol-beer-serving')).toBe(true);
  expect(processHasNoInvestigation('low-alcohol-beer-sales-and-serving')).toBe(true);
  expect(processHasNoInvestigation('e-cigarette-sales')).toBe(true);
  expect(processHasNoInvestigation('tobacco-free-nicotine-product-sales')).toBe(true);
  expect(processHasNoInvestigation('catering-occasion')).toBe(true);
  expect(processHasNoInvestigation('alcohol-serving')).toBe(false);
  expect(processHasNoInvestigation('tobacco-sales-closure')).toBe(false);
  expect(processHasNoInvestigation('action-errand')).toBe(false);
  expect(processHasNoInvestigation('internal-inspection')).toBe(false);
  expect(processHasNoInvestigation(undefined)).toBe(false);
});

test('a phase the model passes on its own counts as visited once the process stands in a later one', () => {
  const anActionErrandInReview = processAt('review_phase');

  expect(hasVisitedSupportProcessStep(SupportProcessStep.REGISTRATION, anActionErrandInReview, [])).toBe(true);
  expect(hasVisitedSupportProcessStep(SupportProcessStep.REVIEW, anActionErrandInReview, [])).toBe(true);
  expect(hasVisitedSupportProcessStep(SupportProcessStep.INVESTIGATION, anActionErrandInReview, [])).toBe(false);
});

test('a step stays visited after the process has left it, whether or not a gate reported it', () => {
  const afterTheDecision = processAt('follow_up_phase');
  const onItsWayToTheDecision = processAt('external_task_create_decision');

  expect(hasVisitedSupportProcessStep(SupportProcessStep.DECISION, afterTheDecision, [])).toBe(true);
  expect(hasVisitedSupportProcessStep(SupportProcessStep.CLOSING, afterTheDecision, [])).toBe(false);
  expect(hasVisitedSupportProcessStep(SupportProcessStep.INVESTIGATION, onItsWayToTheDecision, [])).toBe(true);
});

test('the action errand leaves its decision phase by itself, so there is no gate to offer', () => {
  const decidingAnActionErrand = {
    ...processAt('decision_phase', ['decision_updated', 'decision_not_needed', 'process_cancelled']),
    processKey: 'action-errand',
  } as ErrandProcess;

  expect(supportProcessStepName(decidingAnActionErrand)).toBe(SupportProcessStep.DECISION);
  expect(awaitedGateOfStep(decidingAnActionErrand, SupportProcessStep.DECISION)).toBeUndefined();
});

test('the review is past once the process stands in a later step or is finished', () => {
  const at = (currentActivityId: string, processStatus = 'WAITING') =>
    ({ currentActivityId, processStatus } as ErrandProcess);

  expect(supportProcessIsPastReview(undefined)).toBe(false);
  expect(supportProcessIsPastReview(at('registration_phase'))).toBe(false);
  expect(supportProcessIsPastReview(at('review_phase'))).toBe(false);
  expect(supportProcessIsPastReview(at('investigation_phase'))).toBe(true);
  expect(supportProcessIsPastReview(at('decision_phase'))).toBe(true);
  expect(supportProcessIsPastReview(at('anything', 'COMPLETED'))).toBe(true);
});
