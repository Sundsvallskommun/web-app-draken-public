'use client';

import type { Decision, ErrandProcess, ProcessSignal } from '@common/data-contracts/supportmanagement/data-contracts';
import { useSnackbar } from '@sk-web-gui/react';
import { useConfigStore, useSupportStore, useUserStore } from '@stores/index';
import { completeSupportDecision, isSupportDecisionDraft } from '@supportmanagement/services/support-decision-service';
import {
  closeSupportErrand,
  getSupportErrandById,
  Resolution,
  setSupportErrandAdmin,
  setSupportErrandStatus,
  Status,
  SupportErrand,
} from '@supportmanagement/services/support-errand-service';
import {
  completeSupportInvestigation,
  getSupportInvestigation,
  isSupportInvestigationCompleted,
} from '@supportmanagement/services/support-investigation-service';
import { getSupportMeasures, hasSupportActionPoints } from '@supportmanagement/services/support-measure-service';
import {
  awaitedGateOfStep,
  getSupportErrandProcess,
  getSupportErrandProcessState,
  isSupportInspectionProcess,
  isSupportProcessCompleted,
  isSupportProcessSignalStale,
  processFilesADecisionBasis,
  requestsSupportActionErrand,
  sendSupportProcessSignal,
  startSupportProcess,
  SupportProcessStep,
  SupportProcessStepName,
  supportProcessStepName,
} from '@supportmanagement/services/support-process-service';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ProcessAction, signalIsRequired } from './process-step-actions';
import { errandOnNextStep } from './process-step-progress';

const A_MOVE_IS_FORGOTTEN_AFTER = 120000;

const NO_GATE_TO_LEAVE_BY = 'no gate to leave by';
const THE_DOCUMENT_WAS_NOT_FILED = 'the document was not filed';

interface StepContext {
  supportErrand: SupportErrand;
  step: SupportProcessStepName | undefined;
  process: ErrandProcess | undefined;
  processIsOver: boolean;
  /** Eligible keys for a manual start. */
  processKeys?: string[];
  onSubmit?: () => Promise<any>;
  reset: (errand: SupportErrand) => void;
}

/** Carrying a step out: taking the errand, concluding a decision, leaving by the gate, and following where it lands. */
export const useProcessStepRun = ({
  supportErrand,
  step,
  process,
  processIsOver,
  processKeys,
  onSubmit,
  reset,
}: StepContext) => {
  const { t } = useTranslation();
  const toastMessage = useSnackbar();
  const user = useUserStore((s) => s.user);
  const administrators = useUserStore((s) => s.administrators);
  const municipalityId = useConfigStore((s) => s.municipalityId);
  const setSupportErrand = useSupportStore((s) => s.setSupportErrand);
  const setActiveTabKey = useSupportStore((s) => s.setActiveTabKey);
  const setProcessSignal = useSupportStore((s) => s.setProcessSignal);
  const decisionJsonWriter = useSupportStore((s) => s.decisionJsonWriter);
  const decisionDocumentFiler = useSupportStore((s) => s.decisionDocumentFiler);
  const [running, setRunning] = useState<string>();
  const awaitedMove = useRef<{ from: SupportProcessStepName; tabKey: string; at: number } | undefined>(undefined);

  const errandId = supportErrand.id!;

  useEffect(() => {
    const move = awaitedMove.current;
    if (!move) return;

    if (Date.now() - move.at > A_MOVE_IS_FORGOTTEN_AFTER) {
      awaitedMove.current = undefined;
      return;
    }
    if (!step || step === move.from) return;

    awaitedMove.current = undefined;
    setActiveTabKey(move.tabKey);
  }, [step, setActiveTabKey]);

  const tellTheHandler = (message: string, status: 'success' | 'error') =>
    toastMessage({ position: 'bottom', closeable: false, message, status });

  const sendSignal = (signal: string) => sendSupportProcessSignal(errandId, municipalityId, signal);

  const doneMessage = (action: ProcessAction): string => {
    const aDecisionBasisIsFiled = action.completesInvestigation && processFilesADecisionBasis(process?.processKey);
    if (aDecisionBasisIsFiled) return t(`common:process.actions.${action.key}.done_with_decision_basis`);

    return t(`common:process.actions.${action.key}.done`);
  };

  /** Starts the process and lets the poller pick it up once the engine has registered it. */
  const startTheProcess = async () => {
    await startSupportProcess(errandId, municipalityId, processKeys?.length === 1 ? processKeys[0] : undefined);
    setProcessSignal({ errandId, at: Date.now() });
  };

  const sendSignalToleratingAStepAlreadyLeft = (signal: string) =>
    sendSignal(signal).catch((error) => {
      if (!isSupportProcessSignalStale(error)) throw error;
    });

  const processAsItStands = async (): Promise<ErrandProcess | undefined> =>
    (await getSupportErrandProcessState(errandId, municipalityId).catch(() => undefined))?.process ?? process;

  /** The outcome the tillsyn is closed with: the draft about to be concluded, or the decision already carrying one. */
  const outcomeThatClosesTheInspection = (decisions: Decision[] | undefined): string | undefined => {
    const decided = (decisions ?? []).filter((decision) => !!decision.outcome);
    return (decided.find(isSupportDecisionDraft) ?? decided[0])?.outcome;
  };

  /** The gate the step is left by, and the inspection outcome it was read from where the step has one. */
  const gateToLeaveTheStep = async (
    action: ProcessAction,
    current: ErrandProcess | undefined,
    decisionsInHand: Decision[] | undefined
  ): Promise<{ gate: ProcessSignal | undefined; outcome?: string }> => {
    if (!action.needsSignal) return { gate: undefined };
    current ??= await processAsItStands();
    const outcome =
      step === SupportProcessStep.DECISION && isSupportInspectionProcess(current)
        ? outcomeThatClosesTheInspection(decisionsInHand)
        : undefined;
    return { gate: awaitedGateOfStep(current, step, outcome), outcome };
  };

  const takeErrand = async () => {
    await onSubmit?.();

    const currentAdmin = supportErrand.assignedUserId
      ? undefined
      : administrators.find((a) => a.adAccount === user.username);

    if (currentAdmin) {
      await setSupportErrandAdmin(
        errandId,
        municipalityId,
        currentAdmin.adAccount,
        Status.ONGOING,
        currentAdmin.adAccount
      );
      return;
    }

    await setSupportErrandStatus(errandId, municipalityId, Status.ONGOING);
  };

  const closeThroughRemainingGates = async (action: ProcessAction): Promise<SupportErrand | undefined> => {
    if (action.needsSignal && !processIsOver) {
      const onClosure = await errandOnNextStep(errandId, municipalityId, SupportProcessStep.FOLLOW_UP);
      const closureProcess = getSupportErrandProcess(onClosure);
      const closureSignal = awaitedGateOfStep(closureProcess, SupportProcessStep.CLOSING);

      if (closureSignal?.name) {
        await sendSupportProcessSignal(errandId, municipalityId, closureSignal.name);
        await errandOnNextStep(errandId, municipalityId, SupportProcessStep.CLOSING);
      } else if (!isSupportProcessCompleted(closureProcess)) {
        throw new Error('The process did not reach the step that closes the errand');
      }
    }

    await closeSupportErrand(errandId, municipalityId, action.resolution ?? Resolution.CLOSED);
    return (await getSupportErrandById(errandId, municipalityId)).errand;
  };

  /**
   * The document is filed before the decision is concluded, and the step is given up when it cannot be: a
   * concluded decision is read-only and the step has moved on by then, so a letter that failed to render could
   * never be filed at all. Left this way the decision stays a draft and the handler can try again.
   *
   * The price is that a document filed by an attempt the conclusion then failed is filed again by the next one.
   * An attachment too many can be removed; a concluded decision without its letter cannot be mended.
   */
  const concludeAnyDraftDecision = async (
    decisionsInHand: Decision[] | undefined
  ): Promise<boolean | typeof THE_DOCUMENT_WAS_NOT_FILED> => {
    const draft = decisionsInHand?.find(isSupportDecisionDraft);
    if (!draft?.id) return false;

    await decisionJsonWriter?.(draft.id);

    const filed = await (decisionDocumentFiler?.() ?? Promise.resolve()).then(
      () => true,
      () => false
    );
    if (!filed) return THE_DOCUMENT_WAS_NOT_FILED;

    await completeSupportDecision(errandId, municipalityId, draft.id);
    return true;
  };

  const completeAnyOpenInvestigation = async () => {
    const investigation = await getSupportInvestigation(errandId, municipalityId);
    if (!investigation?.id || isSupportInvestigationCompleted(investigation)) return;

    await completeSupportInvestigation(errandId, municipalityId, investigation);
  };

  const leaveTheStep = async (
    action: ProcessAction,
    decisionsInHand: Decision[] | undefined
  ): Promise<boolean | typeof NO_GATE_TO_LEAVE_BY> => {
    const { gate } = await gateToLeaveTheStep(action, undefined, decisionsInHand);
    if (!gate?.name) return signalIsRequired(action, processIsOver) ? NO_GATE_TO_LEAVE_BY : false;

    const send = action.completesDecision ? sendSignalToleratingAStepAlreadyLeft : sendSignal;
    await send(gate.name);
    return true;
  };

  const errandAfterTheStep = async (action: ProcessAction): Promise<SupportErrand | undefined> => {
    if (action.closesErrand) return closeThroughRemainingGates(action);

    return (await getSupportErrandById(errandId, municipalityId).catch(() => ({ errand: undefined }))).errand;
  };

  const watchTheProcessUnlessItHasMoved = (stepped: SupportErrand | undefined) => {
    const stage = stepped ? getSupportErrandProcess(stepped) : undefined;
    const hasNowhereLeftToGo = isSupportProcessCompleted(stage);
    const hasMovedAlready = !!stepped && supportProcessStepName(stage) !== step;
    if (hasMovedAlready || hasNowhereLeftToGo) return;

    setProcessSignal({ errandId, at: Date.now() });
  };

  const recoverFromAFailedStep = async (action: ProcessAction, error: unknown) => {
    awaitedMove.current = undefined;
    tellTheHandler(
      isSupportProcessSignalStale(error)
        ? t('common:process.actions.stale')
        : t(`common:process.actions.${action.key}.error`),
      'error'
    );

    const updated = await getSupportErrandById(errandId, municipalityId).catch(() => undefined);
    if (updated) setSupportErrand(updated.errand);
  };

  const run = async (action: ProcessAction, decisionsInHand: Decision[] | undefined) => {
    setRunning(action.key);
    try {
      if (action.startsProcess) {
        await startTheProcess();
        tellTheHandler(t(`common:process.actions.${action.key}.done`), 'success');
        return;
      }

      if (action.takesErrand) {
        await takeErrand();
      }

      if (action.completesInvestigation) {
        await completeAnyOpenInvestigation();
      }

      // Checked before the decision is concluded, while it can still be changed. A process that has already left
      // the step (another tab, an earlier attempt) is not stopped here: it is finished as any errand is.
      const current =
        action.completesDecision && isSupportInspectionProcess(process) ? await processAsItStands() : undefined;
      if (current && supportProcessStepName(current) === step) {
        // That an outcome has been decided at all is settled before the step is run, by requiresDecisionOutcome.
        const { gate } = await gateToLeaveTheStep(action, current, decisionsInHand);
        if (!gate?.name) {
          tellTheHandler(t('common:process.actions.inspection_outcome_without_step'), 'error');
          return;
        }
        if (
          requestsSupportActionErrand(gate) &&
          !hasSupportActionPoints(await getSupportMeasures(errandId, municipalityId))
        ) {
          tellTheHandler(t('common:process.actions.action_points_needed'), 'error');
          return;
        }
      }

      let decisionWasConcluded = false;
      if (action.completesDecision) {
        const concluded = await concludeAnyDraftDecision(decisionsInHand);
        if (concluded === THE_DOCUMENT_WAS_NOT_FILED) {
          tellTheHandler(t('common:process.actions.document_not_filed'), 'error');
          return;
        }
        decisionWasConcluded = concluded;
      }

      const signalWasSent = await leaveTheStep(action, decisionsInHand);
      if (signalWasSent === NO_GATE_TO_LEAVE_BY) {
        tellTheHandler(t('common:process.actions.not_ready'), 'error');
        return;
      }

      if (action.tabKey && step) {
        awaitedMove.current = { from: step, tabKey: action.tabKey, at: Date.now() };
      }

      const stepped = await errandAfterTheStep(action);
      if (stepped) {
        setSupportErrand(stepped);
        reset(stepped);
      }

      if (signalWasSent || decisionWasConcluded) {
        watchTheProcessUnlessItHasMoved(stepped);
      }

      if (action.tabKey && !awaitedMove.current) setActiveTabKey(action.tabKey);
      tellTheHandler(doneMessage(action), 'success');
    } catch (error) {
      await recoverFromAFailedStep(action, error);
    } finally {
      setRunning(undefined);
    }
  };

  return { running, run };
};
