import {
  HandoverErrand,
  HandoverErrandRequest,
  HandoverInclude,
  HandoverPreview,
  HandoverSourceAction,
  Label,
  NamespaceConfig,
} from '@common/data-contracts/supportmanagement/data-contracts';
import { appConfig } from '@config/appconfig';
import { forwardResolution, Status } from '@supportmanagement/services/support-errand-service';
import {
  executeHandover,
  getHandoverPreview,
  getNamespaceConfigs,
  getNamespaceMetadata,
  HandoverError,
} from '@supportmanagement/services/support-handover-service';
import { SupportMetadata } from '@supportmanagement/services/support-metadata-service';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';

import {
  getHandoverBestEffortCandidates,
  getHandoverLabelSuggestion,
  HandoverBestEffortCandidate,
  hasHandoverBestEffortMapping,
  isHandoverLabelSuggestionPicked,
} from './handover-label-suggestion';

export type HandoverStep = 1 | 2;

/** Target namespaces of the casedata forward flow (MEX and PT). Every other namespace uses the handover. */
const CASEDATA_FORWARD_NAMESPACES = new Set(['SBK_MEX', 'SBK_PARKING_PERMIT']);

export const isCasedataForwardTarget = (namespace?: string): boolean =>
  !!namespace && CASEDATA_FORWARD_NAMESPACES.has(namespace);

/**
 * TEMPORARY – per-namespace categorization model during the migration to labels.
 *
 * These namespaces still use TWO-level categorization (category/type) in the handover modal:
 *   - CONTACTCENTER     (Kontaktcenter)
 *   - ROB
 * Every other target is categorized in its label tree and gets the classification the preview suggests.
 *
 * REMOVE this list – and always classify via labels – once the API migration to labels is done for
 * all namespaces.
 */
const TWO_LEVEL_CATEGORIZATION_NAMESPACES = new Set(['CONTACTCENTER', 'ROB']);

const defaultIncludes = (): HandoverInclude => ({
  stakeholders: true,
  externalTags: true,
  parameters: true,
  jsonParameters: true,
  attachments: true,
  businessRelated: true,
  escalationEmail: true,
  contactReasonDescription: true,
});

/** Nothing below the last picked label is left to pick. */
const isCompletePath = (path: Label[]): boolean => path.length > 0 && (path.at(-1)?.labels?.length ?? 0) === 0;

/** Key of a target in the per-target caches (preview, idempotency key). */
const targetKey = (municipalityId: string, namespace?: string): string => `${municipalityId}:${namespace}`;

interface UseSupportHandoverArgs {
  errandId?: string;
  sourceMunicipalityId: string;
  sourceNamespace?: string;
  /** Only load target namespaces while this is true (e.g. the modal is open) – avoids a request on
   * every errand mount and in apps that never open the handover. */
  active?: boolean;
}

/**
 * Orchestrates the supportmanagement -> supportmanagement handover flow: loading target namespaces,
 * fetching/caching the preview, holding the user's mapping choices and executing the handover with a
 * stable idempotency key. UI rendering lives in the presentational components.
 */
export const useSupportHandover = ({
  errandId,
  sourceMunicipalityId,
  sourceNamespace,
  active,
}: UseSupportHandoverArgs) => {
  const [namespaceConfigs, setNamespaceConfigs] = useState<NamespaceConfig[]>([]);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [step, setStep] = useState<HandoverStep>(1);

  const [previewCache, setPreviewCache] = useState<Record<string, HandoverPreview>>({});
  const [preview, setPreview] = useState<HandoverPreview | undefined>(undefined);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | undefined>(undefined);

  // Target namespace metadata, cached per namespace.
  const [targetMetadata, setTargetMetadata] = useState<SupportMetadata | undefined>(undefined);
  const [metadataCache, setMetadataCache] = useState<Record<string, SupportMetadata>>({});
  // The target currently being previewed – drives the categorization model (see below).
  const [selectedTarget, setSelectedTarget] = useState<NamespaceConfig | undefined>(undefined);
  const selectedNamespace = selectedTarget?.namespace ?? '';
  // Mirror of the selected namespace for async guards (the state value is stale inside promise callbacks).
  const selectedNamespaceRef = useRef<string>('');

  // Mapping selections
  const [mappingCategory, setMappingCategory] = useState<string>('');
  const [mappingType, setMappingType] = useState<string>('');
  const [mappingContactReason, setMappingContactReason] = useState<string>('');
  // The path picked in the target's label tree, top down.
  const [targetLabels, setTargetLabels] = useState<Label[]>([]);

  // Idempotency keys per target (`${municipality}:${namespace}`). A stable key is generated the first
  // time a target reaches step 2 and reused for every retry and whenever the user returns to that
  // target, so a retry never creates a duplicate errand – even after switching targets in between.
  const [idempotencyKeys, setIdempotencyKeys] = useState<Record<string, string>>({});

  const [handoverLoading, setHandoverLoading] = useState(false);
  const [handoverError, setHandoverError] = useState<string | undefined>(undefined);
  const [labelChoiceRejected, setLabelChoiceRejected] = useState(false);

  useEffect(() => {
    // The casedata namespaces (MEX, PT) are targets too, so the list is needed even without useHandover.
    const shouldLoadTargets = active && appConfig.features.useDepartmentEscalation && sourceMunicipalityId;
    if (shouldLoadTargets) {
      void getNamespaceConfigs(sourceMunicipalityId).then((configs) => {
        setNamespaceConfigs(configs);
        setTargetsLoaded(true);
      });
    }
  }, [active, sourceMunicipalityId]);

  /** Targets the errand can be handed over to, excluding the source namespace. Without useHandover
   * only the casedata forward (MEX, PT) is available. */
  const handoverTargets = useMemo(
    () =>
      namespaceConfigs.filter(
        (config) =>
          config.namespace &&
          config.namespace !== sourceNamespace &&
          (appConfig.features.useHandover || isCasedataForwardTarget(config.namespace))
      ),
    [namespaceConfigs, sourceNamespace]
  );

  // TEMPORARY: the classification model is decided per target namespace. The namespaces in
  // TWO_LEVEL_CATEGORIZATION_NAMESPACES use category/type; every other namespace uses labels.
  // Remove this branch (always use labels) once the labels migration is complete.
  const targetUsesLabels = !!selectedNamespace && !TWO_LEVEL_CATEGORIZATION_NAMESPACES.has(selectedNamespace);

  const applyPreviewDefaults = useCallback((data: HandoverPreview) => {
    const mappingRequired = data.mappingRequired;
    setMappingCategory(mappingRequired?.classification?.suggestedCategory ?? '');
    setMappingType(mappingRequired?.classification?.suggestedType ?? '');
    setMappingContactReason(mappingRequired?.contactReason?.suggested ?? '');
  }, []);

  // The target path the preview suggests. Read from the per-target caches: the preview and metadata
  // state still hold the previous target's until the new one has loaded.
  const labelSuggestion = useMemo(
    () =>
      targetUsesLabels
        ? getHandoverLabelSuggestion(
            metadataCache[selectedNamespace]?.labels?.labelStructure,
            previewCache[targetKey(sourceMunicipalityId, selectedNamespace)]?.mappingRequired?.labels?.mappings
          )
        : undefined,
    [targetUsesLabels, metadataCache, previewCache, sourceMunicipalityId, selectedNamespace]
  );

  const labelBestEffort = useMemo((): { candidates: HandoverBestEffortCandidate[] } | undefined => {
    const mappings =
      previewCache[targetKey(sourceMunicipalityId, selectedNamespace)]?.mappingRequired?.labels?.mappings;
    if (!targetUsesLabels || labelSuggestion || !hasHandoverBestEffortMapping(mappings)) {
      return undefined;
    }
    return {
      candidates: getHandoverBestEffortCandidates(metadataCache[selectedNamespace]?.labels?.labelStructure, mappings),
    };
  }, [targetUsesLabels, labelSuggestion, metadataCache, previewCache, sourceMunicipalityId, selectedNamespace]);

  /** Sets the picked path; a new pick clears a rejected choice. */
  const pickTargetLabels = useCallback((path: Label[]) => {
    setTargetLabels(path);
    setLabelChoiceRejected(false);
  }, []);

  // Preselect the suggestion until a path is picked. The picker never reports an empty path and a new
  // target clears the pick (runPreview), so the user's own choice is never overwritten.
  useEffect(() => {
    if (labelSuggestion && targetLabels.length === 0) {
      setTargetLabels(labelSuggestion.path);
    }
  }, [labelSuggestion, targetLabels]);

  /**
   * Clears the handover session state – choices, preview, errors, message and the per-target preview
   * and idempotency-key caches. Called when the modal is opened/closed so each session starts fresh.
   * (The namespace-config and per-namespace metadata caches are kept; they are not errand-specific.)
   * The preview cache survives step 1↔2 navigation because reset runs only on open/close, not on
   * navigation.
   */
  const reset = useCallback(() => {
    setStep(1);
    setPreview(undefined);
    setPreviewError(undefined);
    setHandoverError(undefined);
    setLabelChoiceRejected(false);
    setIdempotencyKeys({});
    setPreviewCache({});
    setTargetLabels([]);
    setSelectedTarget(undefined);
    selectedNamespaceRef.current = '';
  }, []);

  /** Fetches (or reuses a cached) preview for the given target and advances to step 2. */
  const runPreview = useCallback(
    async (target: NamespaceConfig) => {
      if (!errandId || !target.namespace) {
        return;
      }
      const namespace = target.namespace;
      if (namespace !== selectedNamespaceRef.current) {
        setTargetLabels([]);
        setLabelChoiceRejected(false);
      }
      setSelectedTarget(target);
      selectedNamespaceRef.current = namespace;
      setPreviewError(undefined);

      // Load the target namespace metadata (cached) – used for display names (two-level) and the
      // label tree (label categorization). Fetched in parallel with the preview (not awaited).
      const cachedMetadata = metadataCache[namespace];
      if (cachedMetadata) {
        setTargetMetadata(cachedMetadata);
      } else {
        void getNamespaceMetadata(sourceMunicipalityId, namespace).then((metadata) => {
          setMetadataCache((prev) => ({ ...prev, [namespace]: metadata }));
          // Ignore a result that resolved after the user switched to another target.
          if (selectedNamespaceRef.current === namespace) {
            setTargetMetadata(metadata);
          }
        });
      }

      const cacheKey = targetKey(sourceMunicipalityId, namespace);
      // Ensure this target has a stable idempotency key (kept across retries and target switches).
      setIdempotencyKeys((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: uuidv4() }));

      const cached = previewCache[cacheKey];
      if (cached) {
        setPreview(cached);
        applyPreviewDefaults(cached);
        setStep(2);
        return;
      }
      setPreviewLoading(true);
      try {
        const data = await getHandoverPreview(sourceMunicipalityId, errandId, {
          targetNamespace: namespace,
          targetMunicipalityId: sourceMunicipalityId,
        });
        setPreviewCache((prev) => ({ ...prev, [cacheKey]: data }));
        setPreview(data);
        applyPreviewDefaults(data);
        setStep(2);
      } catch (error) {
        setPreviewError((error as HandoverError).message);
      } finally {
        setPreviewLoading(false);
      }
    },
    [errandId, sourceMunicipalityId, previewCache, metadataCache, applyPreviewDefaults]
  );

  const buildRequest = useCallback(
    (target: NamespaceConfig): HandoverErrandRequest => {
      // The category/type picked in the modal (two-level targets), otherwise the preview's suggestion. Left out
      // when there is neither: SupportManagement only requires one where the target validates CATEGORY or TYPE.
      const classification =
        mappingCategory || mappingType
          ? { category: mappingCategory || undefined, type: mappingType || undefined }
          : undefined;
      const labels = targetUsesLabels ? targetLabels.map((label) => label.id).filter((id): id is string => !!id) : [];

      return {
        target: { namespace: target.namespace as string, municipalityId: sourceMunicipalityId },
        mapping: {
          // A handed-over errand always starts as NEW in the target namespace.
          status: Status.NEW,
          classification,
          // labels is required and must always be a list.
          labels,
          contactReason: mappingContactReason || undefined,
          channel: 'WEB_UI',
        },
        // Always copy everything that can be copied. Letting the user choose is a future enhancement.
        include: defaultIncludes(),
        // Mirror the casedata (MEX) forward: the source errand is closed with the same status/resolution.
        sourceHandling: {
          action: HandoverSourceAction.CLOSE,
          status: Status.SOLVED,
          resolution: forwardResolution(),
          closingComment: 'Överlämnad till annan drake',
        },
      };
    },
    [sourceMunicipalityId, targetUsesLabels, mappingCategory, mappingType, targetLabels, mappingContactReason]
  );

  /** Executes the handover. `message` (markup) is added as an internal conversation on the new errand.
   * Returns the result on success (caller closes the modal like the MEX forward); on 4xx keeps step 2
   * and exposes the error. */
  const runHandover = useCallback(
    async (target: NamespaceConfig, message: string): Promise<HandoverErrand | undefined> => {
      if (!errandId) {
        return undefined;
      }
      // Reuse this target's stable idempotency key (set in runPreview before step 2).
      const idempotencyKey = idempotencyKeys[targetKey(sourceMunicipalityId, target.namespace)] ?? uuidv4();
      setHandoverError(undefined);
      setHandoverLoading(true);
      try {
        return await executeHandover(sourceMunicipalityId, errandId, buildRequest(target), idempotencyKey, message);
      } catch (error) {
        const handoverError = error as HandoverError;
        setHandoverError(handoverError.message);
        if (handoverError.status === 400 && labelBestEffort) {
          setLabelChoiceRejected(true);
        }
        return undefined;
      } finally {
        setHandoverLoading(false);
      }
    },
    [errandId, sourceMunicipalityId, buildRequest, idempotencyKeys, labelBestEffort]
  );

  /** True when every namespace-bound field that requires a decision has an answer. */
  const requiredMappingsAnswered = useMemo(() => {
    const mappingRequired = preview?.mappingRequired;
    if (targetUsesLabels) {
      if (!isCompletePath(targetLabels)) {
        return false;
      }
    } else {
      const classificationCandidates = mappingRequired?.classification?.candidates;
      if (
        classificationCandidates &&
        Object.keys(classificationCandidates).length &&
        (!mappingCategory || !mappingType)
      ) {
        return false;
      }
    }
    if (mappingRequired?.contactReason?.candidates?.length && !mappingContactReason) {
      return false;
    }
    return true;
  }, [preview, targetUsesLabels, mappingCategory, mappingType, mappingContactReason, targetLabels]);

  return {
    namespaceConfigs,
    handoverTargets,
    targetsLoaded,
    step,
    setStep,
    preview,
    previewLoading,
    previewError,
    targetMetadata,
    targetUsesLabels,
    mapping: {
      category: mappingCategory,
      type: mappingType,
      contactReason: mappingContactReason,
    },
    setMappingCategory,
    setMappingType,
    setMappingContactReason,
    targetLabels,
    setTargetLabels: pickTargetLabels,
    labelSuggestion,
    labelBestEffort,
    labelChoiceRejected,
    labelSuggestionPicked: isHandoverLabelSuggestionPicked(labelSuggestion, targetLabels),
    handoverLoading,
    handoverError,
    runPreview,
    runHandover,
    requiredMappingsAnswered,
    reset,
  };
};

export type SupportHandoverState = ReturnType<typeof useSupportHandover>;
