import type {
  ErrandProcess,
  ErrandProcessOverview,
  Label,
  PageProcessActivity,
  ProcessActivity,
  ProcessSignal,
} from '@common/data-contracts/supportmanagement/data-contracts';
import { apiService } from '@common/services/api-service';

import { SupportErrand } from './support-errand-service';
import type { SupportMetadata } from './support-metadata-service';

const SupportProcessStatus = {
  RUNNING: 'RUNNING',
  WAITING: 'WAITING',
  RETRYING: 'RETRYING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;

const PROCESS_STATUS_KEYS: Record<string, string> = {
  [SupportProcessStatus.RUNNING]: 'common:process.status.running',
  [SupportProcessStatus.WAITING]: 'common:process.status.waiting',
  [SupportProcessStatus.RETRYING]: 'common:process.status.retrying',
  [SupportProcessStatus.COMPLETED]: 'common:process.status.completed',
  [SupportProcessStatus.FAILED]: 'common:process.status.failed',
};

export const getSupportErrandProcess = (errand: SupportErrand | undefined): ErrandProcess | undefined =>
  errand?.process;

export const hasSupportErrandProcess = (errand: SupportErrand | undefined): boolean =>
  Boolean(getSupportErrandProcess(errand)?.processStatus);

/**
 * Support Management carries the process status as a string rather than an enum, so that a value
 * added later does not break a client generated from the schema. A value the translations do not
 * cover is handed back as it stands instead of being treated as an error.
 */
export const supportProcessStatusKey = (status: string | undefined): string =>
  status ? PROCESS_STATUS_KEYS[status] ?? status : '';

export const isSupportProcessFailed = (process: ErrandProcess | undefined): boolean =>
  process?.processStatus === SupportProcessStatus.FAILED;

export const isSupportProcessCompleted = (process: ErrandProcess | undefined): boolean =>
  process?.processStatus === SupportProcessStatus.COMPLETED;

export const isSupportProcessWorking = (process: ErrandProcess | undefined): boolean =>
  process?.processStatus === SupportProcessStatus.RUNNING || process?.processStatus === SupportProcessStatus.RETRYING;

/**
 * The steps the AoT process runs, in the order the business describes them. The process model has
 * one subprocess per step and reports the one it is in as `currentActivityId`; until the model can
 * hand over its own step list, the mapping from activity to step lives here.
 */
export const SupportProcessStep = {
  REGISTRATION: 'REGISTRATION',
  REVIEW: 'REVIEW',
  INVESTIGATION: 'INVESTIGATION',
  DECISION: 'DECISION',
  FOLLOW_UP: 'FOLLOW_UP',
  CLOSING: 'CLOSING',
} as const;

export type SupportProcessStepName = (typeof SupportProcessStep)[keyof typeof SupportProcessStep];

const SUPPORT_PROCESS_STEPS: {
  name: SupportProcessStepName;
  translationKey: string;
  activityIds: string[];
  gate: string;
}[] = [
  {
    name: SupportProcessStep.REGISTRATION,
    translationKey: 'common:process.steps.registration',
    activityIds: ['registration_phase', 'register_phase'],
    gate: 'registration_completed',
  },
  {
    name: SupportProcessStep.REVIEW,
    translationKey: 'common:process.steps.review',
    activityIds: ['review_phase'],
    gate: 'review_completed',
  },
  {
    name: SupportProcessStep.INVESTIGATION,
    translationKey: 'common:process.steps.investigation',
    activityIds: ['investigation_phase'],
    gate: 'investigation_completed',
  },
  {
    name: SupportProcessStep.DECISION,
    translationKey: 'common:process.steps.decision',
    activityIds: ['decision_phase'],
    gate: 'decision_completed',
  },
  {
    name: SupportProcessStep.FOLLOW_UP,
    translationKey: 'common:process.steps.follow_up',
    activityIds: ['follow_up_phase'],
    gate: 'follow_up_completed',
  },
  {
    name: SupportProcessStep.CLOSING,
    translationKey: 'common:process.steps.closing',
    activityIds: ['closure_phase', 'closing_phase', 'complete_phase'],
    gate: 'closure_completed',
  },
];

export const supportProcessStepKeys = (): string[] => SUPPORT_PROCESS_STEPS.map((step) => step.translationKey);

const EXTERNAL_TASK_KEYS: Record<string, string> = {
  external_task_notify_processing_started: 'common:process.activities.notify_processing_started',
  external_task_set_complete_at: 'common:process.activities.set_complete_at',
  external_task_create_decision_basis: 'common:process.activities.create_decision_basis',
  external_task_create_decision: 'common:process.activities.create_decision',
  external_task_check_decision: 'common:process.activities.check_decision',
  external_task_create_asset: 'common:process.activities.create_asset',
  external_task_complete_process: 'common:process.activities.complete_process',
  external_task_cancel_process: 'common:process.activities.cancel_process',
};

const ACTIVITY_KEYS = new Map<string, string>([
  ...SUPPORT_PROCESS_STEPS.flatMap((step) => step.activityIds.map((id) => [id, step.translationKey] as const)),
  ...Object.entries(EXTERNAL_TASK_KEYS),
]);

export const supportProcessActivityKey = (activityId: string | undefined): string | undefined =>
  activityId ? ACTIVITY_KEYS.get(activityId) : undefined;

const PROCESS_KEY_ATTRIBUTE = 'processKey';

const labelWithItsOwn = (label: Label): Label[] => [label, ...(label.labels ?? []).flatMap(labelWithItsOwn)];

const startsProcess = (label: Label, processKey: string): boolean =>
  label.attributes?.some((attribute) => attribute.key === PROCESS_KEY_ATTRIBUTE && attribute.value === processKey) ===
  true;

/**
 * The processes that end their investigation phase by rendering the decision basis and filing it on the errand as a
 * PDF (external_task_create_decision_basis in pw-alkt). The closure, action and inspection processes have an
 * investigation phase too, but no basis is written there, so nothing is promised to the handler for those.
 */
const PROCESS_KEYS_FILING_A_DECISION_BASIS = [
  'alcohol-serving',
  'alcohol-serving-addition',
  'alcohol-serving-change',
  'tobacco-sales',
  'tobacco-sales-change',
];

export const processFilesADecisionBasis = (processKey: string | undefined): boolean =>
  !!processKey && PROCESS_KEYS_FILING_A_DECISION_BASIS.includes(processKey);

/**
 * The notification processes in pw-alkt run their investigation phase straight through, with no gate for the handler
 * to send, so there is nothing to investigate and the errand goes on to follow-up by itself. An investigation tab
 * that can never be opened for those only looks broken, so it is left out.
 */
const PROCESS_KEYS_WITHOUT_AN_INVESTIGATION = new Set([
  'catering-occasion',
  'e-cigarette-sales',
  'low-alcohol-beer-sales',
  'low-alcohol-beer-sales-and-serving',
  'low-alcohol-beer-serving',
  'tobacco-free-nicotine-product-sales',
]);

export const processHasNoInvestigation = (processKey: string | undefined): boolean =>
  !!processKey && PROCESS_KEYS_WITHOUT_AN_INVESTIGATION.has(processKey);

export const supportProcessName = (processKey: string | undefined, metadata: SupportMetadata | undefined): string => {
  if (!processKey) return '';

  const labels = (metadata?.labels?.labelStructure ?? []).flatMap(labelWithItsOwn);
  return labels.find((label) => startsProcess(label, processKey))?.displayName ?? '';
};

const PHASE_OF_EXTERNAL_TASK: Record<string, SupportProcessStepName> = {
  external_task_notify_processing_started: SupportProcessStep.REVIEW,
  external_task_set_complete_at: SupportProcessStep.INVESTIGATION,
  external_task_create_decision_basis: SupportProcessStep.INVESTIGATION,
  external_task_create_decision: SupportProcessStep.DECISION,
  external_task_check_decision: SupportProcessStep.DECISION,
  external_task_create_asset: SupportProcessStep.DECISION,
  external_task_complete_process: SupportProcessStep.CLOSING,
};

/**
 * Which of the steps the process is at, or -1 for an activity the mapping does not know. A finished
 * process is at the last step whichever activity it ended on, since its errand is done.
 */
export const supportProcessStepIndex = (process: ErrandProcess | undefined): number => {
  if (!process) return -1;
  if (isSupportProcessCompleted(process)) return SUPPORT_PROCESS_STEPS.length - 1;
  const activityId = process.currentActivityId;
  if (!activityId) return -1;
  return SUPPORT_PROCESS_STEPS.findIndex((step) => step.activityIds.includes(activityId));
};

/** The step the process stands in, or undefined for an activity the mapping does not know. */
export const supportProcessStepName = (process: ErrandProcess | undefined): SupportProcessStepName | undefined =>
  SUPPORT_PROCESS_STEPS[supportProcessStepIndex(process)]?.name;

export const supportProcessShownStepIndex = (process: ErrandProcess | undefined): number => {
  const standingInAPhase = supportProcessStepIndex(process);
  if (standingInAPhase >= 0) return standingInAPhase;

  const onItsWayTo = process?.currentActivityId ? PHASE_OF_EXTERNAL_TASK[process.currentActivityId] : undefined;
  return onItsWayTo ? SUPPORT_PROCESS_STEPS.findIndex((step) => step.name === onItsWayTo) : -1;
};

/** True once the process has left the review, on its way to a later step or finished. */
export const supportProcessIsPastReview = (process: ErrandProcess | undefined): boolean =>
  supportProcessShownStepIndex(process) >
  SUPPORT_PROCESS_STEPS.findIndex((step) => step.name === SupportProcessStep.REVIEW);

export const supportProcessPhaseKey = (process: ErrandProcess | undefined): string | undefined =>
  supportProcessStepKeys()[supportProcessShownStepIndex(process)];

/** Whether the process has taken the errand beyond the step, by the phase it is shown in. */
export const hasSupportProcessPassedStep = (
  step: SupportProcessStepName,
  process: ErrandProcess | undefined
): boolean =>
  supportProcessShownStepIndex(process) > SUPPORT_PROCESS_STEPS.findIndex((candidate) => candidate.name === step);

export interface SupportProcessState {
  process: ErrandProcess | undefined;
  /** startable.status from SM: AVAILABLE, or why not. */
  startability: string | undefined;
  /** startable.processKeys from SM; several need a choice. */
  processKeys: string[];
}

export const getSupportErrandProcessState = (errandId: string, municipalityId: string): Promise<SupportProcessState> =>
  apiService
    .get<ErrandProcessOverview>(`supportprocess/${municipalityId}/${errandId}`)
    .then((res) => ({
      process: res.data?.processes?.find((candidate) => candidate.processStatus),
      startability: res.data?.startable?.status,
      processKeys: res.data?.startable?.processKeys ?? [],
    }))
    .catch((e) => {
      console.error('Something went wrong when reading the process');
      throw e;
    });

const START_PENDING = 'START_PENDING';
const START_AVAILABLE = 'AVAILABLE';

export const supportProcessIsOnItsWay = (startability: string | undefined): boolean => startability === START_PENDING;

/** AVAILABLE covers MANUAL labels and automatic starts that never happened; anything else is no. */
export const supportProcessIsStartable = (startability: string | undefined): boolean =>
  startability === START_AVAILABLE;

export const getSupportProcessActivities = (errandId: string, municipalityId: string): Promise<ProcessActivity[]> =>
  apiService
    .get<PageProcessActivity>(`supportprocess/${municipalityId}/${errandId}/activities`)
    .then((res) => res.data.content ?? [])
    .catch((e) => {
      console.error('Something went wrong when fetching process activities');
      throw e;
    });

export const supportProcessStepKeyOfGate = (gate: string | undefined): string | undefined =>
  SUPPORT_PROCESS_STEPS.find((candidate) => candidate.gate === gate)?.translationKey;

const gateOfSupportProcessStep = (step: SupportProcessStepName): string | undefined =>
  SUPPORT_PROCESS_STEPS.find((candidate) => candidate.name === step)?.gate;

const gateHasBeenSent = (gate: string | undefined, activities: ProcessActivity[]): boolean =>
  !!gate && activities.some((activity) => activity.activityId === gate);

/**
 * Whether the errand has been through the step. A phase the model passes on its own has no gate to report - the
 * action errand's registration is one - so a step the process has already left counts as visited even though no
 * signal was ever sent for it.
 */
export const hasVisitedSupportProcessStep = (
  step: SupportProcessStepName,
  process: ErrandProcess | undefined,
  activities: ProcessActivity[]
): boolean =>
  Boolean(process) &&
  (supportProcessStepName(process) === step ||
    hasSupportProcessPassedStep(step, process) ||
    gateHasBeenSent(gateOfSupportProcessStep(step), activities));

/**
 * What the process waits for from the handler right now. The names come from the process model and
 * are relayed as they are, so a gate added to the model shows up here without a change in Draken.
 */
const supportProcessAwaitingSignals = (process: ErrandProcess | undefined): ProcessSignal[] =>
  process?.awaitingSignals ?? [];

const INSPECTION_PROCESS_KEYS = ['internal-inspection', 'external-inspection'];

/** Inspections leave the decision step by the protocol's summary instead of decision_completed. */
const INSPECTION_DECISION_GATES: Record<string, string> = {
  approved: 'inspection_approved',
  actionRequired: 'action_errand_requested',
};

/**
 * Whether the process has a way out of the decision phase for the summary the handler chose. The protocol offers
 * more summaries than the model has gates for, and the ones without a gate are read off the map rather than
 * written down a second time, so a summary that is given a gate leads on by itself.
 */
export const inspectionSummaryLeadsOn = (summary: string | undefined): boolean =>
  !!summary && !!INSPECTION_DECISION_GATES[summary];

export const requestsSupportActionErrand = (signal: ProcessSignal | undefined): boolean =>
  signal?.name === INSPECTION_DECISION_GATES.actionRequired;

export const isSupportInspectionProcess = (process: ErrandProcess | undefined): boolean =>
  INSPECTION_PROCESS_KEYS.includes(process?.processKey ?? '');

export const awaitedGateOfStep = (
  process: ErrandProcess | undefined,
  step: SupportProcessStepName | undefined,
  inspectionSummary?: string
): ProcessSignal | undefined => {
  const gate =
    step === SupportProcessStep.DECISION && isSupportInspectionProcess(process)
      ? INSPECTION_DECISION_GATES[inspectionSummary ?? '']
      : step && gateOfSupportProcessStep(step);
  return supportProcessAwaitingSignals(process).find((signal) => signal.name === gate);
};

export const sendSupportProcessSignal = (errandId: string, municipalityId: string, signal: string): Promise<void> =>
  apiService
    .post<void, { signal: string }>(`supportprocess/${municipalityId}/${errandId}/signals`, { signal })
    .then(() => undefined)
    .catch((e) => {
      console.error('Something went wrong when stepping the process');
      throw e;
    });

/** A signal the process no longer waits for: the button is stale and the errand has to be read again. */
export const isSupportProcessSignalStale = (error: unknown): boolean =>
  (error as { response?: { status?: number } })?.response?.status === 409;

/** Key optional when the labels point at exactly one process. */
export const startSupportProcess = (errandId: string, municipalityId: string, processKey?: string): Promise<void> =>
  apiService
    .post<void, { processKey?: string }>(
      `supportprocess/${municipalityId}/${errandId}/start`,
      processKey ? { processKey } : {}
    )
    .then(() => undefined)
    .catch((e) => {
      console.error('Something went wrong when starting the process');
      throw e;
    });
