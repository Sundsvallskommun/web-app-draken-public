import {
  Label,
  LabelCandidate,
  LabelMapping,
  MatchReason,
} from '@common/data-contracts/supportmanagement/data-contracts';
import { describe, expect, test } from 'vitest';

import {
  bestEffortDisplayPath,
  findPickedBestEffortCandidate,
  getHandoverBestEffortCandidates,
  getHandoverLabelSuggestion,
  hasHandoverBestEffortMapping,
  isHandoverLabelSuggestionPicked,
} from './handover-label-suggestion';

// Resource paths deliberately unrelated to the ids: suggestions are resolved by id, never by path.
const label = (id: string, classification: string, labels: Label[] = [], deprecated = false): Label => ({
  id,
  classification,
  resourceName: `NAME_${id}`,
  resourcePath: `PATH/${id}`,
  displayName: id,
  labels,
  ...(deprecated && { deprecated }),
});

const type = (id: string, children: Label[] = [], deprecated = false) => label(id, 'TYPE', children, deprecated);
const category = (id: string, types: Label[] = [], deprecated = false) => label(id, 'CATEGORY', types, deprecated);
const department = (id: string, categories: Label[] = []) => label(id, 'DEPARTMENT', categories);

const suggestion = (suggestedTargetId?: string, matchReason?: MatchReason): LabelMapping => ({
  sourceId: `source-${suggestedTargetId}`,
  suggestedTargetId,
  matchReason,
});

const ids = (labels: Label[] | undefined) => (labels ?? []).map((l) => l.id);

// LOP: CATEGORY > TYPE. KS: DEPARTMENT > CATEGORY > TYPE.
const lopTree = () => [
  category('SALARY', [type('PAYSLIP'), type('OTHER')]),
  category('PENSION', [type('GENERAL')]),
  category('OLD', [type('LEGACY')], true),
];
const ksTree = () => [department('KSK', [category('SERVICE', [type('S1')])])];

describe('getHandoverLabelSuggestion', () => {
  test('suggests the path to the deepest suggested label, with its match reason', () => {
    const result = getHandoverLabelSuggestion(lopTree(), [
      suggestion('SALARY', MatchReason.DISPLAY_NAME_EXACT),
      suggestion('PAYSLIP', MatchReason.RESOURCE_PATH_MATCH),
    ]);

    expect(ids(result?.path)).toEqual(['SALARY', 'PAYSLIP']);
    expect(result?.matchReason).toBe(MatchReason.RESOURCE_PATH_MATCH);
  });

  test('keeps the first suggestion when two are equally deep, even from different branches', () => {
    const result = getHandoverLabelSuggestion(lopTree(), [suggestion('GENERAL'), suggestion('PAYSLIP')]);

    expect(ids(result?.path)).toEqual(['PENSION', 'GENERAL']);
  });

  test('suggests a path that stops at a category, leaving the type to the user', () => {
    expect(ids(getHandoverLabelSuggestion(lopTree(), [suggestion('PENSION')])?.path)).toEqual(['PENSION']);
  });

  test('ignores a path that stops above the first selectable level', () => {
    expect(getHandoverLabelSuggestion(ksTree(), [suggestion('KSK')])).toBeUndefined();
    expect(ids(getHandoverLabelSuggestion(ksTree(), [suggestion('KSK'), suggestion('SERVICE')])?.path)).toEqual([
      'KSK',
      'SERVICE',
    ]);
  });

  test('ignores a path through a deprecated label', () => {
    expect(getHandoverLabelSuggestion(lopTree(), [suggestion('LEGACY')])).toBeUndefined();
    expect(ids(getHandoverLabelSuggestion(lopTree(), [suggestion('LEGACY'), suggestion('OTHER')])?.path)).toEqual([
      'SALARY',
      'OTHER',
    ]);
  });

  test('ignores suggestions that do not resolve in the categorization tree', () => {
    const treeWithRoot = [label('ROOT', 'ROOT', lopTree()), ...lopTree()];

    expect(getHandoverLabelSuggestion(treeWithRoot, [suggestion('ROOT')])).toBeUndefined();
    expect(getHandoverLabelSuggestion(lopTree(), [suggestion('OTHER_NAMESPACE_LABEL')])).toBeUndefined();
    expect(getHandoverLabelSuggestion(lopTree(), [suggestion(undefined)])).toBeUndefined();
    expect(getHandoverLabelSuggestion(lopTree(), [])).toBeUndefined();
    expect(getHandoverLabelSuggestion(lopTree(), undefined)).toBeUndefined();
    expect(getHandoverLabelSuggestion(undefined, [suggestion('PAYSLIP')])).toBeUndefined();
  });
});

describe('isHandoverLabelSuggestionPicked', () => {
  const suggested = { path: [category('SALARY'), type('PAYSLIP')] };

  test('is true only when the picked path is exactly the suggested one', () => {
    expect(isHandoverLabelSuggestionPicked(suggested, [category('SALARY'), type('PAYSLIP')])).toBe(true);
    expect(isHandoverLabelSuggestionPicked(suggested, [category('SALARY'), type('OTHER')])).toBe(false);
    expect(isHandoverLabelSuggestionPicked(suggested, [category('SALARY')])).toBe(false);
    expect(isHandoverLabelSuggestionPicked(suggested, [])).toBe(false);
    expect(isHandoverLabelSuggestionPicked(undefined, [])).toBe(false);
  });
});

const candidate = (id: string, displayNameChain?: string[]): LabelCandidate => ({
  id,
  displayName: id,
  resourcePath: `PATH/${id}`,
  displayNameChain,
});

const bestEffort = (...matchCandidates: LabelCandidate[]): LabelMapping => ({
  sourceId: 'source-best-effort',
  matchReason: MatchReason.BEST_EFFORT,
  matchCandidates,
});

describe('getHandoverBestEffortCandidates', () => {
  test('resolves the candidates to their paths, nearest first, with the display-name chain', () => {
    const result = getHandoverBestEffortCandidates(lopTree(), [
      bestEffort(candidate('GENERAL', ['Pension', 'Allmänt']), candidate('PAYSLIP', ['Lön', 'Spec'])),
    ]);

    expect(result.map((c) => ids(c.path))).toEqual([
      ['PENSION', 'GENERAL'],
      ['SALARY', 'PAYSLIP'],
    ]);
    expect(result.map(bestEffortDisplayPath)).toEqual(['Pension › Allmänt', 'Lön › Spec']);
    expect(result[0].resourcePath).toBe('PATH/GENERAL');
  });

  test('falls back to the display names of the path when the chain is missing', () => {
    expect(
      bestEffortDisplayPath(getHandoverBestEffortCandidates(lopTree(), [bestEffort(candidate('PAYSLIP'))])[0])
    ).toBe('SALARY › PAYSLIP');
  });

  test('leaves out candidates that cannot be picked, and repeats across mappings', () => {
    const result = getHandoverBestEffortCandidates(ksTree(), [
      bestEffort(candidate('KSK'), candidate('S1'), candidate('MISSING')),
      bestEffort(candidate('S1')),
    ]);
    expect(result.map((c) => c.id)).toEqual(['S1']);
    expect(getHandoverBestEffortCandidates(lopTree(), [bestEffort(candidate('LEGACY'))])).toEqual([]);
  });

  test('ignores mappings that are not BEST_EFFORT', () => {
    const exact = { ...suggestion('PAYSLIP', MatchReason.NAME_EXACT), matchCandidates: [candidate('GENERAL')] };
    expect(getHandoverBestEffortCandidates(lopTree(), [exact])).toEqual([]);
    expect(hasHandoverBestEffortMapping([exact])).toBe(false);
    expect(hasHandoverBestEffortMapping([exact, bestEffort()])).toBe(true);
  });
});

describe('findPickedBestEffortCandidate', () => {
  const candidates = getHandoverBestEffortCandidates(lopTree(), [
    bestEffort(candidate('SALARY'), candidate('PAYSLIP'), candidate('GENERAL')),
  ]);
  const pathTo = (id: string) => candidates.find((c) => c.id === id)?.path ?? [];

  test('finds the deepest candidate the picked path starts with', () => {
    expect(findPickedBestEffortCandidate(candidates, pathTo('PAYSLIP'))?.id).toBe('PAYSLIP');
    expect(findPickedBestEffortCandidate(candidates, pathTo('SALARY'))?.id).toBe('SALARY');
  });

  test('falls back to an ancestor candidate, and finds none for an empty path', () => {
    const other = lopTree()[0];
    expect(findPickedBestEffortCandidate(candidates, [other, other.labels![1]])?.id).toBe('SALARY');
    expect(findPickedBestEffortCandidate(candidates, [])).toBeUndefined();
  });
});
