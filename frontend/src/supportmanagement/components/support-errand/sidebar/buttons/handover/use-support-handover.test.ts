// @vitest-environment jsdom
import {
  HandoverPreview,
  Label,
  LabelMapping,
  MatchReason,
} from '@common/data-contracts/supportmanagement/data-contracts';
import { HandoverError } from '@supportmanagement/services/support-handover-service';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useSupportHandover } from './use-support-handover';

const service = vi.hoisted(() => ({
  getNamespaceConfigs: vi.fn(),
  getNamespaceMetadata: vi.fn(),
  getHandoverPreview: vi.fn(),
  executeHandover: vi.fn(),
}));

vi.mock('@config/appconfig', () => ({
  appConfig: { features: { useDepartmentEscalation: true, useHandover: true } },
}));
vi.mock('@supportmanagement/services/support-errand-service', () => ({
  Status: { NEW: 'NEW', SOLVED: 'SOLVED' },
  forwardResolution: () => 'PREPARED',
}));
vi.mock('@supportmanagement/services/support-handover-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supportmanagement/services/support-handover-service')>()),
  ...service,
}));

const label = (id: string, classification: string, displayName: string, labels: Label[] = []): Label => ({
  id,
  classification,
  displayName,
  resourceName: id,
  resourcePath: id,
  labels,
});

const payslip = label('PAYSLIP', 'TYPE', 'Lönespecifikation');
const salary = label('SALARY', 'CATEGORY', 'Lön', [payslip]);
const general = label('GENERAL', 'TYPE', 'Allmänt');
const pension = label('PENSION', 'CATEGORY', 'Pension', [general]);

const TARGET = {
  namespace: 'SALARYANDPENSION',
  municipalityId: '2281',
  displayName: 'Lön och pension',
  shortCode: 'LOP',
};

const bestEffort: LabelMapping = {
  sourceId: 'source-type',
  matchReason: MatchReason.BEST_EFFORT,
  matchCandidates: [
    { id: 'GENERAL', displayNameChain: ['Pension', 'Allmänt'] },
    { id: 'PAYSLIP', displayNameChain: ['Lön', 'Lönespecifikation'] },
  ],
};
const exact: LabelMapping = {
  sourceId: 'source-category',
  suggestedTargetId: 'PAYSLIP',
  matchReason: MatchReason.NAME_EXACT,
};

const preview = (mappings: LabelMapping[]): HandoverPreview => ({
  mappingRequired: { labels: { candidates: [], mappings } },
  sourceHandling: { statusCandidates: [] },
  notCopyable: [],
  warnings: [],
});

const mount = async (mappings: LabelMapping[]) => {
  service.getHandoverPreview.mockResolvedValue(preview(mappings));
  const hook = renderHook(() =>
    useSupportHandover({ errandId: 'errand-1', sourceMunicipalityId: '2281', sourceNamespace: 'CONTACTCENTER' })
  );
  await act(() => hook.result.current.runPreview(TARGET));
  await waitFor(() => expect(hook.result.current.targetMetadata).toBeDefined());
  return hook;
};

beforeEach(() => {
  service.getNamespaceConfigs.mockResolvedValue([]);
  service.getNamespaceMetadata.mockResolvedValue({ labels: { labelStructure: [salary, pension] } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useSupportHandover – categorization without an exact match (BEST_EFFORT)', () => {
  test('preselects nothing and holds the handover until a complete path is chosen', async () => {
    const { result } = await mount([bestEffort]);

    expect(result.current.labelBestEffort?.candidates.map((c) => c.id)).toEqual(['GENERAL', 'PAYSLIP']);
    expect(result.current.targetLabels).toEqual([]);
    expect(result.current.requiredMappingsAnswered).toBe(false);

    act(() => result.current.setTargetLabels([pension]));
    expect(result.current.requiredMappingsAnswered).toBe(false);

    act(() => result.current.setTargetLabels(result.current.labelBestEffort!.candidates[0].path));
    expect(result.current.targetLabels.map((l) => l.id)).toEqual(['PENSION', 'GENERAL']);
    expect(result.current.requiredMappingsAnswered).toBe(true);
  });

  test('preselects an exact match for another source label, as before', async () => {
    const { result } = await mount([bestEffort, exact]);

    expect(result.current.labelBestEffort).toBeUndefined();
    await waitFor(() => expect(result.current.targetLabels.map((l) => l.id)).toEqual(['SALARY', 'PAYSLIP']));
    expect(result.current.requiredMappingsAnswered).toBe(true);
  });

  test('marks the choice when execute rejects it with a 400, until the user picks again', async () => {
    const { result } = await mount([bestEffort]);
    act(() => result.current.setTargetLabels(result.current.labelBestEffort!.candidates[1].path));
    service.executeHandover.mockRejectedValue(new HandoverError('Bad Request', 400));

    await act(() => result.current.runHandover(TARGET, ''));
    expect(result.current.handoverError).toBe('Bad Request');
    expect(result.current.labelChoiceRejected).toBe(true);

    act(() => result.current.setTargetLabels(result.current.labelBestEffort!.candidates[0].path));
    expect(result.current.labelChoiceRejected).toBe(false);
  });

  test('does not mark the categorization for a 400 when it needed no choice', async () => {
    const { result } = await mount([exact]);
    await waitFor(() => expect(result.current.requiredMappingsAnswered).toBe(true));
    service.executeHandover.mockRejectedValue(new HandoverError('Bad Request', 400));

    await act(() => result.current.runHandover(TARGET, ''));
    expect(result.current.labelChoiceRejected).toBe(false);
  });
});
