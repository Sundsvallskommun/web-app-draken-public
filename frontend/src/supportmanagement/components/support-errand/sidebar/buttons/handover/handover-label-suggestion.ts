import {
  Label,
  LabelCandidate,
  LabelMapping,
  MatchReason,
} from '@common/data-contracts/supportmanagement/data-contracts';
import {
  findLabelPath,
  getCategorizationStructure,
  getClassificationDepth,
  isLabelDeprecated,
} from '@supportmanagement/services/support-label-service';

/** A path stops below the first selectable level (CATEGORY) and runs through no deprecated label. */
const isPickablePath = (structure: Label[]) => {
  const firstSelectableDepth = getClassificationDepth(structure, 'CATEGORY') ?? 0;
  return (path: Label[]): boolean => path.length > firstSelectableDepth && !path.some(isLabelDeprecated);
};

/** The path in the target's label tree that the handover preview suggests, and on what basis. */
export interface HandoverLabelSuggestion {
  path: Label[];
  matchReason?: MatchReason;
}

/**
 * Turns the preview's per-source-label suggestions into one path to preselect. Each suggested target is
 * resolved by id in the target's categorization tree (a resource path does not follow the resource names,
 * so it is never split) and the deepest path wins. A path that stops above the first selectable level
 * (CATEGORY) or runs through a deprecated label cannot be picked and is no suggestion. Undefined when no
 * suggestion resolves, e.g. a target ROOT label (the tree comes trimmed below it).
 */
export const getHandoverLabelSuggestion = (
  labelStructure: Label[] | undefined,
  mappings: LabelMapping[] | undefined
): HandoverLabelSuggestion | undefined => {
  const structure = getCategorizationStructure(labelStructure);
  const isPickable = isPickablePath(structure);

  return (mappings ?? [])
    .map((mapping) => ({ path: findLabelPath(structure, mapping.suggestedTargetId), matchReason: mapping.matchReason }))
    .filter(({ path }) => isPickable(path))
    .reduce<HandoverLabelSuggestion | undefined>(
      (deepest, suggestion) => (!deepest || suggestion.path.length > deepest.path.length ? suggestion : deepest),
      undefined
    );
};

/** Whether the picked path is exactly the suggested one. */
export const isHandoverLabelSuggestionPicked = (
  suggestion: HandoverLabelSuggestion | undefined,
  pickedPath: Label[]
): boolean =>
  !!suggestion &&
  suggestion.path.length === pickedPath.length &&
  suggestion.path.every((label, index) => label.id === pickedPath[index]?.id);

/** A candidate the user has to choose between when the preview found no exact match (BEST_EFFORT), with
 * its path in the target's categorization tree, top down. */
export type HandoverBestEffortCandidate = LabelCandidate & { id: string; path: Label[] };

/** Display names from the root to the candidate, e.g. "Bygglov › Ansökan › Tillbyggnad"; from its path
 * when the preview leaves out the chain. */
export const bestEffortDisplayPath = (candidate: HandoverBestEffortCandidate): string => {
  const chain = candidate.displayNameChain?.length
    ? candidate.displayNameChain
    : candidate.path.map((label) => label.displayName || label.resourceName || '');
  return chain.join(' › ');
};

/**
 * The nearest candidates of the preview's BEST_EFFORT mappings, nearest first as the backend orders them,
 * one entry per label. Each is resolved by id in the target's categorization tree; a candidate that is
 * not in it, stops above the first selectable level or runs through a deprecated label cannot be picked
 * and is left out.
 */
export const getHandoverBestEffortCandidates = (
  labelStructure: Label[] | undefined,
  mappings: LabelMapping[] | undefined
): HandoverBestEffortCandidate[] => {
  const structure = getCategorizationStructure(labelStructure);
  const isPickable = isPickablePath(structure);
  const seen = new Set<string>();

  return (mappings ?? [])
    .filter((mapping) => mapping.matchReason === MatchReason.BEST_EFFORT)
    .flatMap((mapping) => mapping.matchCandidates ?? [])
    .flatMap((candidate) => {
      const path = findLabelPath(structure, candidate.id);
      if (!candidate.id || seen.has(candidate.id) || !isPickable(path)) {
        return [];
      }
      seen.add(candidate.id);
      return [{ ...candidate, id: candidate.id, path }];
    });
};

/** Whether the preview found no exact match for some source label, so the user has to choose. */
export const hasHandoverBestEffortMapping = (mappings: LabelMapping[] | undefined): boolean =>
  (mappings ?? []).some((mapping) => mapping.matchReason === MatchReason.BEST_EFFORT);

/** The candidate whose path the picked path starts with (the deepest one), if any. */
export const findPickedBestEffortCandidate = (
  candidates: HandoverBestEffortCandidate[],
  pickedPath: Label[]
): HandoverBestEffortCandidate | undefined =>
  candidates
    .filter(
      (candidate) =>
        candidate.path.length <= pickedPath.length &&
        candidate.path.every((label, index) => label.id === pickedPath[index]?.id)
    )
    .reduce<HandoverBestEffortCandidate | undefined>(
      (deepest, candidate) => (!deepest || candidate.path.length > deepest.path.length ? candidate : deepest),
      undefined
    );
