// @vitest-environment jsdom
import { Label } from '@common/data-contracts/supportmanagement/data-contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FC, ReactNode, SelectHTMLAttributes } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { HandoverBestEffortCandidate } from './handover-label-suggestion';
import { HandoverReview } from './handover-review.component';
import { SupportHandoverState } from './use-support-handover';

vi.mock('@sk-web-gui/react', () => {
  const passthrough: FC<{ children?: ReactNode; 'data-cy'?: string }> = ({ children, 'data-cy': dataCy }) => (
    <div data-testid={dataCy}>{children}</div>
  );
  const Select = ({
    children,
    'data-cy': dataCy,
    ...props
  }: SelectHTMLAttributes<HTMLSelectElement> & { 'data-cy'?: string }) => (
    <select data-testid={dataCy} {...props}>
      {children}
    </select>
  );
  const Option = ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  );
  Select.Option = Option;
  const Alert = Object.assign(passthrough, {
    Icon: () => null,
    Select,
    Content: Object.assign(passthrough, { Description: passthrough }),
  });
  return {
    Alert,
    FormControl: ({
      children,
      invalid,
      'data-cy': dataCy,
    }: {
      children: ReactNode;
      invalid?: boolean;
      'data-cy'?: string;
    }) => (
      <div data-testid={dataCy} data-invalid={String(!!invalid)}>
        {children}
      </div>
    ),
    FormLabel: passthrough,
    FormErrorMessage: passthrough,
    Icon: () => null,
    Select,
  };
});

vi.mock('@supportmanagement/components/support-errand-basics-form/LabelTreePicker', () => ({
  LabelTreePicker: ({ value }: { value?: Label[] }) => (
    <div data-testid="label-tree-picker">{(value ?? []).map((l) => l.displayName).join(' / ')}</div>
  ),
}));

const label = (id: string, displayName: string): Label => ({
  id,
  displayName,
  classification: 'TYPE',
  resourceName: id,
  labels: [],
});

const candidate = (id: string, displayPath: string, resourcePath: string): HandoverBestEffortCandidate => ({
  id,
  path: [label(`${id}-parent`, 'Förälder'), label(id, displayPath)],
  displayNameChain: displayPath.split(' › '),
  resourcePath,
});

const handoverState = (overrides: Partial<SupportHandoverState>): SupportHandoverState =>
  ({
    preview: { mappingRequired: { labels: { candidates: [], mappings: [] } }, warnings: [] },
    targetUsesLabels: true,
    targetMetadata: { labels: { labelStructure: [] } },
    targetLabels: [],
    setTargetLabels: vi.fn(),
    labelSuggestionPicked: false,
    labelChoiceRejected: false,
    mapping: { category: '', type: '', contactReason: '' },
    ...overrides,
  } as unknown as SupportHandoverState);

afterEach(cleanup);

describe('HandoverReview – categorization without an exact match', () => {
  const candidates = [
    candidate('general', 'Pension › Allmänt', 'PENSION/ALLMANT'),
    candidate('other-a', 'Lön › Övrigt', 'LON/OVRIGT'),
    candidate('other-b', 'Lön › Övrigt', 'LON/ANNAT'),
  ];

  test('warns and lists the candidates by full path, nearest first, with nothing chosen', () => {
    const { container } = render(<HandoverReview handover={handoverState({ labelBestEffort: { candidates } })} />);

    expect(container.querySelector('[data-cy="handover-best-effort-warning"]')?.textContent).toContain(
      'Kategoriseringen kunde inte matchas entydigt hos mottagaren'
    );
    const select = screen.getByTestId('handover-best-effort-select') as HTMLSelectElement;
    expect(select.value).toBe('');
    // The resource path tells apart candidates whose display-name paths read the same.
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      'Välj alternativ',
      'Pension › Allmänt',
      'Lön › Övrigt (LON/OVRIGT)',
      'Lön › Övrigt (LON/ANNAT)',
    ]);
    expect(screen.queryByTestId('handover-best-effort-error')).toBeNull();
  });

  test('picks the path of the chosen candidate', () => {
    const setTargetLabels = vi.fn();
    render(<HandoverReview handover={handoverState({ labelBestEffort: { candidates }, setTargetLabels })} />);

    fireEvent.change(screen.getByTestId('handover-best-effort-select'), { target: { value: 'general' } });

    expect(setTargetLabels).toHaveBeenCalledWith(candidates[0].path);
  });

  test('shows the chosen candidate as selected', () => {
    render(
      <HandoverReview handover={handoverState({ labelBestEffort: { candidates }, targetLabels: candidates[1].path })} />
    );

    expect((screen.getByTestId('handover-best-effort-select') as HTMLSelectElement).value).toBe('other-a');
  });

  test('marks the field when execute rejected the handover', () => {
    render(<HandoverReview handover={handoverState({ labelBestEffort: { candidates }, labelChoiceRejected: true })} />);

    expect(screen.getByTestId('handover-best-effort').dataset.invalid).toBe('true');
    expect(screen.getByTestId('handover-best-effort-error').textContent).toContain(
      'Mottagaren kräver ett val av kategori och ärendetyp'
    );
  });

  test('shows no warning when the categorization has an exact match', () => {
    render(<HandoverReview handover={handoverState({ labelBestEffort: undefined })} />);

    expect(screen.queryByTestId('handover-best-effort')).toBeNull();
    expect(screen.getByTestId('label-tree-picker')).toBeTruthy();
  });
});
