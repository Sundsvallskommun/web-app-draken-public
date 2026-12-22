// @vitest-environment jsdom
import { renderTemplatePdf } from '@common/services/template-render-service';
import { useConfigStore, useSupportStore, useUserStore } from '@stores/index';
import { inspectionProtocolTemplate } from '@supportmanagement/inspection-protocols';
import { getSupportAttachments, saveSupportAttachments } from '@supportmanagement/services/support-attachment-service';
import {
  deleteSupportInvestigationJsonParameter,
  getSupportInvestigation,
  saveSupportInvestigation,
  saveSupportInvestigationJsonParameter,
  startSupportInvestigation,
} from '@supportmanagement/services/support-investigation-service';
import {
  getSupportMeasures,
  saveSupportMeasures,
  unlinkSupportMeasureAttachment,
  uploadSupportMeasureAttachment,
} from '@supportmanagement/services/support-measure-service';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import dayjs from 'dayjs';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { InspectionProtocol } from './inspection-protocol.component';

const internal = inspectionProtocolTemplate('internal_inspection')!;

// Translates from the Swedish language file, so the test reads the texts the handler sees.
// Latest is 2.0; saved fixtures keep their own version.
vi.mock('@common/components/json/utils/schema-utils', () => ({
  getLatestRjsfSchema: vi.fn(async (municipalityId: string, name: string) => ({
    schemaId: `${municipalityId}_${name}_2.0`,
  })),
}));

vi.mock('react-i18next', async () => {
  const sv = (await import('../../../../../../public/locales/sv/common.json')).default;
  const lookup = (key: string) =>
    key
      .replace(/^common:/, '')
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], sv);
  const t = (key: string, options?: Record<string, unknown>) => {
    const value =
      lookup(key) ?? (typeof options?.count === 'number' && lookup(`${key}_${options.count === 1 ? 'one' : 'other'}`));
    return typeof value === 'string'
      ? value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ''))
      : value ?? key;
  };
  return { useTranslation: () => ({ t }) };
});
const showConfirmation = vi.fn();
vi.mock('@sk-web-gui/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSnackbar: () => vi.fn(),
  useConfirm: () => ({ showConfirmation }),
}));
vi.mock('@common/services/template-render-service', () => ({
  renderTemplatePdf: vi.fn(),
}));
vi.mock('@supportmanagement/services/support-attachment-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSupportAttachments: vi.fn(),
  saveSupportAttachments: vi.fn(),
}));
vi.mock('@supportmanagement/services/support-investigation-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSupportInvestigation: vi.fn(),
  startSupportInvestigation: vi.fn(),
  saveSupportInvestigation: vi.fn(),
  saveSupportInvestigationJsonParameter: vi.fn(),
  deleteSupportInvestigationJsonParameter: vi.fn(),
}));
vi.mock('@supportmanagement/services/support-measure-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSupportMeasures: vi.fn(),
  saveSupportMeasures: vi.fn(),
  uploadSupportMeasureAttachment: vi.fn(),
  unlinkSupportMeasureAttachment: vi.fn(),
}));

const ERRAND_ID = 'errand-1';
const nothing = { create: [], update: [], remove: [] };
const measures = [
  { id: 'm1', type: 'INTERNAL', title: 'Ålderskontroll', attachments: [] },
  {
    id: 'm2',
    type: 'INTERNAL',
    title: 'Serveringstider följs',
    result: 'COMPLETED',
    description: 'Stängde 01:00',
    attachments: [],
  },
  { id: 'x1', type: 'EXTERNAL', title: 'Sätt upp skylt om åldersgräns', attachments: [] },
];
const investigation = {
  id: 'inv-1',
  type: 'external_inspection',
  title: 'Serveringstillstånd – tillsyn',
  version: 3,
  jsonParameters: [
    {
      key: 'aot_external_inspection_protocol',
      schemaId: '2281_aot_external_inspection_protocol_1.0',
      value: { visit: 'closed', guestCount: '80' },
    },
  ],
};

const mount = () => render(<InspectionProtocol writable={true} setHasContent={vi.fn()} />);
const state = () => useSupportStore.getState();
const saver = () => state().tabSavers.investigation;
const template = () => screen.getByLabelText('Protokollmall') as HTMLSelectElement;
const card = (dataCy: string) => within(document.querySelector<HTMLElement>(`[data-cy="${dataCy}"]`)!);

beforeEach(() => {
  vi.clearAllMocks();
  useSupportStore.setState({
    supportErrand: {
      id: ERRAND_ID,
      errandNumber: 'AOT-26100063',
      status: 'ONGOING',
      customer: [{ organizationName: 'Exempel AB', organizationNumber: '556000-0000' }],
    } as never,
    tabSavers: {},
    unsavedTabs: {},
  });
  useConfigStore.setState({ municipalityId: '2281' } as never);
  useUserStore.setState({ user: { name: 'Anna Andersson', permissions: { canEditSupportManagement: true } } } as never);
  showConfirmation.mockResolvedValue(true);
  vi.mocked(renderTemplatePdf).mockResolvedValue(window.btoa('%PDF-1.7'));
  vi.mocked(saveSupportAttachments).mockResolvedValue([]);
  vi.mocked(getSupportAttachments).mockResolvedValue([]);
  vi.mocked(getSupportMeasures).mockResolvedValue(measures);
  vi.mocked(getSupportInvestigation).mockResolvedValue(investigation);
  vi.mocked(saveSupportMeasures).mockResolvedValue(undefined);
  vi.mocked(startSupportInvestigation).mockResolvedValue({ ...investigation, id: 'inv-new' });
  vi.mocked(saveSupportInvestigation).mockResolvedValue(investigation);
  vi.mocked(saveSupportInvestigationJsonParameter).mockResolvedValue(investigation);
  vi.mocked(unlinkSupportMeasureAttachment).mockResolvedValue(undefined);
});

afterEach(cleanup);

test('shows the saved template, its answers and a card per control point, and counts the assessed ones', async () => {
  mount();

  expect(await screen.findByDisplayValue('Ålderskontroll')).toBeTruthy();
  expect(template().value).toBe('external_inspection');
  expect(screen.getByDisplayValue('Stängde 01:00')).toBeTruthy();
  expect((screen.getByLabelText('Stängt') as HTMLInputElement).checked).toBe(true);
  expect(screen.getByDisplayValue('80')).toBeTruthy();
  expect(screen.getByDisplayValue('Exempel AB')).toBeTruthy();
  expect(screen.getByText('1 av 2 bedömda - 0 brister')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Godkänt', pressed: true })).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBeFalsy();
});

test('an errand with nothing saved asks for a template; picking one seeds its control points without asking', async () => {
  vi.mocked(getSupportMeasures).mockResolvedValue([]);
  vi.mocked(getSupportInvestigation).mockResolvedValue(undefined);
  mount();

  expect((await screen.findByLabelText('Protokollmall')) as HTMLSelectElement).toBeTruthy();
  expect(template().value).toBe('');
  expect(screen.getByText('Välj mall…')).toBeTruthy();
  expect(screen.queryByDisplayValue('Belastningsregistret')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Skapa tillsynsprotokoll' })).toBeNull();
  expect(screen.queryByText(/bedömda/)).toBeNull();

  await act(async () => {
    fireEvent.change(template(), { target: { value: 'internal_inspection' } });
  });
  expect(showConfirmation).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('Belastningsregistret')).toBeTruthy();
  expect(screen.getByText('0 av 5 bedömda - 0 brister')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Lägg till foto' })).toBeNull();
  expect(state().unsavedTabs.investigation).toBe(true);

  fireEvent.click(screen.getAllByRole('button', { name: 'Godkänt' })[1]);
  const written = internal.controlPoints.map((title, index) => ({
    id: `c${index}`,
    type: 'INTERNAL',
    title,
    result: index === 1 ? 'COMPLETED' : null,
    created: `2026-10-14T08:00:0${index}Z`,
  }));
  vi.mocked(getSupportMeasures).mockResolvedValue(written);
  vi.mocked(getSupportInvestigation).mockResolvedValue({ id: 'inv-new', type: 'internal_inspection', version: 1 });
  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    {
      create: [
        { type: 'INTERNAL', title: 'Granskning via upplysningstjänsten Syna/Svensk faktakontroll' },
        { type: 'INTERNAL', title: 'Belastningsregistret', result: 'COMPLETED' },
        { type: 'INTERNAL', title: 'Skatteverket' },
        { type: 'INTERNAL', title: 'Kronofogden' },
        { type: 'INTERNAL', title: 'Annat' },
      ],
      update: [],
      remove: [],
    },
    nothing,
    nothing,
  ]);
  expect(startSupportInvestigation).toHaveBeenCalledWith(ERRAND_ID, '2281', 'Inre tillsyn', [], {
    type: 'internal_inspection',
  });
  expect(saveSupportInvestigationJsonParameter).toHaveBeenCalledWith(
    ERRAND_ID,
    '2281',
    'inv-new',
    'aot_internal_inspection_protocol',
    {
      schemaId: '2281_aot_internal_inspection_protocol_2.0',
      value: expect.objectContaining({ businessName: 'Exempel AB' }),
    }
  );
  expect(saveSupportInvestigation).not.toHaveBeenCalled();

  // After the save the page shows what was written: each point once, now saved, so photos can be added.
  expect(await screen.findAllByRole('button', { name: 'Lägg till foto' })).toHaveLength(5);
  expect(screen.getAllByDisplayValue('Belastningsregistret')).toHaveLength(1);
  expect(screen.getByText('1 av 5 bedömda - 0 brister')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(false);
});

const inspectionErrand = (errandType: string) => ({
  ...state().supportErrand,
  labels: [
    { classification: 'CATEGORY', resourceName: 'INSPECTION' },
    { classification: 'TYPE', resourceName: errandType },
  ],
});

test('the errand type decides the protocol: it is picked, locked and seeded with its control points', async () => {
  vi.mocked(getSupportMeasures).mockResolvedValue([]);
  vi.mocked(getSupportInvestigation).mockResolvedValue(undefined);
  useSupportStore.setState({ supportErrand: inspectionErrand('EXTERNAL_INSPECTION') as never });
  mount();

  expect(await screen.findByText('Yttre tillsyn')).toBeTruthy();
  expect(screen.queryByLabelText('Protokollmall')).toBeNull();
  expect(screen.queryByText('Välj mall…')).toBeNull();
  expect(screen.getByDisplayValue('Nykterhet (3:5, 3:8, 8:20)')).toBeTruthy();
  expect(screen.getByText('0 av 8 bedömda - 0 brister')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });
  expect(startSupportInvestigation).toHaveBeenCalledWith(ERRAND_ID, '2281', 'Yttre tillsyn', [], {
    type: 'external_inspection',
  });
});

test('the protocol the errand type names is locked once it is saved too', async () => {
  useSupportStore.setState({ supportErrand: inspectionErrand('EXTERNAL_INSPECTION') as never });
  mount();

  expect(await screen.findByDisplayValue('Ålderskontroll')).toBeTruthy();
  expect(screen.getByText('Yttre tillsyn')).toBeTruthy();
  expect(screen.queryByLabelText('Protokollmall')).toBeNull();
  expect(state().unsavedTabs.investigation).toBeFalsy();
});

test('an errand that has another protocol saved keeps the choice, so what was filled in is not lost', async () => {
  useSupportStore.setState({ supportErrand: inspectionErrand('INTERNAL_INSPECTION') as never });
  mount();

  expect(await screen.findByDisplayValue('Ålderskontroll')).toBeTruthy();
  expect(template().value).toBe('external_inspection');
  expect(document.querySelector('[data-cy="protocol-template-locked"]')).toBeNull();
  expect(state().unsavedTabs.investigation).toBeFalsy();
});
test('offers its save under the investigation tab, and takes it back when it closes', async () => {
  const { unmount } = mount();

  await waitFor(() => expect(saver()).toBeTypeOf('function'));
  unmount();
  expect(saver()).toBeUndefined();
});

test('a result marks the tab unsaved, and the save patches only the measures that were edited', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  fireEvent.click(card('measure-m1').getByRole('button', { name: 'Brist' }));
  fireEvent.change(screen.getAllByPlaceholderText('Notering om Ålderskontroll…')[0], {
    target: { value: 'Ingen legitimation begärdes' },
  });
  expect(state().unsavedTabs.investigation).toBe(true);
  expect(screen.getByText('2 av 2 bedömda - 1 brist')).toBeTruthy();

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    {
      create: [],
      update: [{ id: 'm1', patch: { result: 'NOT_COMPLETED', description: 'Ingen legitimation begärdes' } }],
      remove: [],
    },
    nothing,
    nothing,
  ]);
  expect(saveSupportInvestigation).not.toHaveBeenCalled();
});

const summaryOption = (value: string) =>
  document.querySelector<HTMLInputElement>(`[data-cy="protocol-summary-${value}"]`);

const explanationOf = (value: string) =>
  document.querySelector(`[data-cy="protocol-summary-${value}-unavailable"]`)?.textContent;

test('a summary the process has no step for cannot be chosen, and says why at the option', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  expect(summaryOption('approved')?.disabled).toBe(false);
  expect(summaryOption('actionRequired')?.disabled).toBe(false);
  expect(explanationOf('approved')).toBeUndefined();

  expect(summaryOption('revisit')?.disabled).toBe(true);
  expect(summaryOption('investigation')?.disabled).toBe(true);
  expect(explanationOf('revisit')).toContain('Saknar processteg');
  expect(explanationOf('investigation')).toContain('dokumenteras manuellt');
});

test('a summary already saved is shown as it stands, explanation and all, rather than silently dropped', async () => {
  vi.mocked(getSupportInvestigation).mockResolvedValue({
    ...investigation,
    jsonParameters: [
      {
        key: 'aot_external_inspection_protocol',
        schemaId: '2281_aot_external_inspection_protocol_1.0',
        value: { summary: 'revisit' },
      },
    ],
  } as never);
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  expect(summaryOption('revisit')?.checked).toBe(true);
  // What is already chosen stays choosable, so the handler can change it rather than being locked out.
  expect(summaryOption('revisit')?.disabled).toBe(false);
  expect(explanationOf('revisit')).toContain('kan inte avslutas');
});

test('the action points are listed in their own accordion and written as EXTERNAL measures by the same save', async () => {
  mount();

  expect(await screen.findByText('Skapa åtgärdspunkter')).toBeTruthy();
  expect(screen.getByDisplayValue('Sätt upp skylt om åldersgräns')).toBeTruthy();
  expect(card('action-point-x1').getByRole('button', { name: 'Delvis åtgärdad', hidden: true })).toBeTruthy();

  // The accordion starts closed, so its controls are there but not exposed to assistive technology.
  fireEvent.click(screen.getByRole('button', { name: 'Lägg till åtgärdspunkt', hidden: true }));
  fireEvent.change(screen.getByLabelText('Åtgärdspunkt 2'), { target: { value: 'Byt ut prislistan' } });
  fireEvent.change(card('action-point-new-1').getByLabelText('Frist'), { target: { value: '2026-12-01' } });
  fireEvent.change(card('action-point-new-1').getByLabelText('Mål'), { target: { value: 'Skylt vid kassan' } });
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    nothing,
    {
      create: [
        {
          type: 'EXTERNAL',
          title: 'Byt ut prislistan',
          dueAt: dayjs('2026-12-01').startOf('day').format(),
          goal: 'Skylt vid kassan',
        },
      ],
      update: [],
      remove: [],
    },
    nothing,
  ]);
  expect(saveSupportInvestigation).not.toHaveBeenCalled();
});

test('a deadline that has passed is marked, and a point changed since it was written says when it was', async () => {
  vi.mocked(getSupportMeasures).mockResolvedValue([
    {
      id: 'x1',
      type: 'EXTERNAL',
      title: 'Sätt upp skylt om åldersgräns',
      dueAt: '2020-01-01T00:00:00+01:00',
      created: '2019-12-01T08:00:00Z',
      modified: '2019-12-20T09:30:00Z',
      attachments: [],
    },
  ]);
  mount();

  await screen.findByDisplayValue('Sätt upp skylt om åldersgräns');
  expect(card('action-point-x1').getByText('Fristen har passerat')).toBeTruthy();
  expect(card('action-point-x1').getByText('Ändrad 2019-12-20')).toBeTruthy();
});

test('an area is assessed in its own card, observations are picked on a deficiency and written as OBSERVATION measures', async () => {
  const outdoor = {
    id: 'o1',
    type: 'OBSERVATION',
    title: 'Uteservering',
    result: 'NOT_COMPLETED',
    resultText: 'CrowdedTables',
    attachments: [],
  };
  vi.mocked(getSupportMeasures).mockResolvedValue([...measures, outdoor]);
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  expect(screen.getByText('1 av 4 områden bedömda · 1 observation')).toBeTruthy();
  expect(card('observation-Outdoor').getByRole('button', { name: 'Överbelamrade bord', pressed: true })).toBeTruthy();
  expect(card('observation-Indoor').queryByText('Vad observerades?')).toBeNull();

  fireEvent.click(card('observation-Indoor').getByRole('button', { name: 'Brist' }));
  expect(card('observation-Indoor').getByText('Välj minst en observation, eller ändra bedömningen.')).toBeTruthy();
  fireEvent.click(card('observation-Indoor').getByRole('button', { name: 'Glaskross' }));
  fireEvent.click(card('observation-Indoor').getByRole('button', { name: 'Spyor' }));
  expect(card('observation-Indoor').queryByText('Välj minst en observation, eller ändra bedömningen.')).toBeNull();
  fireEvent.click(card('observation-Outdoor').getByRole('button', { name: 'Godkänt' }));
  expect(card('observation-Outdoor').queryByText('Vad observerades?')).toBeNull();
  expect(screen.getByText('2 av 4 områden bedömda · 2 observationer')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    nothing,
    nothing,
    {
      create: [
        {
          type: 'OBSERVATION',
          title: 'Serveringsyta inomhus',
          result: 'NOT_COMPLETED',
          resultText: 'GlassBreakage|Vomit',
        },
      ],
      update: [{ id: 'o1', patch: { result: 'COMPLETED', resultText: '' } }],
      remove: [],
    },
  ]);
});

test('a template without observations shows no areas', async () => {
  vi.mocked(getSupportInvestigation).mockResolvedValue({ ...investigation, type: 'internal_inspection' });
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  expect(screen.queryByText('Observationer')).toBeNull();
});

test('a control point can be added beyond the template, and a saved one removed, by the same save', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  fireEvent.click(screen.getByRole('button', { name: 'Lägg till kontrollpunkt' }));
  expect(screen.getByText('1 av 3 bedömda - 0 brister')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Kontrollpunkt 3'), { target: { value: 'Brandsläckare på plats' } });
  fireEvent.click(card('measure-new-2').getByRole('button', { name: 'Brist' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ta bort kontrollpunkt 2' }));
  expect(screen.queryByDisplayValue('Serveringstider följs')).toBeNull();
  expect(screen.getByText('1 av 2 bedömda - 1 brist')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    {
      create: [{ type: 'INTERNAL', title: 'Brandsläckare på plats', result: 'NOT_COMPLETED' }],
      update: [],
      remove: ['m2'],
    },
    nothing,
    nothing,
  ]);
});

test('a changed answer is saved in the JSON of the investigation, on the schema version it was saved with', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  fireEvent.click(screen.getByLabelText('Polis'));
  fireEvent.change(screen.getByLabelText('Antal gäster'), { target: { value: '120' } });
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [nothing, nothing, nothing]);
  expect(saveSupportInvestigationJsonParameter).toHaveBeenCalledWith(
    ERRAND_ID,
    '2281',
    'inv-1',
    'aot_external_inspection_protocol',
    {
      schemaId: '2281_aot_external_inspection_protocol_1.0',
      value: expect.objectContaining({ visit: 'closed', coordinatedWith: ['police'], guestCount: '120' }),
    }
  );
  expect(deleteSupportInvestigationJsonParameter).not.toHaveBeenCalled();
  expect(saveSupportInvestigation).not.toHaveBeenCalled();
});

test('answers another template left on the investigation are removed by the next save', async () => {
  vi.mocked(getSupportInvestigation).mockResolvedValue({
    ...investigation,
    jsonParameters: [
      ...investigation.jsonParameters,
      { key: 'aot_internal_inspection_protocol', schemaId: '2281_aot_internal_inspection_protocol_1.0', value: {} },
      { key: 'other', schemaId: '2281_other_1.0', value: {} },
    ],
  });
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  fireEvent.change(screen.getByLabelText('Antal gäster'), { target: { value: '120' } });
  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(deleteSupportInvestigationJsonParameter).toHaveBeenCalledTimes(1);
  expect(deleteSupportInvestigationJsonParameter).toHaveBeenCalledWith(
    ERRAND_ID,
    '2281',
    'inv-1',
    'aot_internal_inspection_protocol'
  );
});

test('another template is taken only after the handler confirms, and replaces control points and answers', async () => {
  showConfirmation.mockResolvedValueOnce(false);
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  await act(async () => {
    fireEvent.change(template(), { target: { value: 'internal_inspection' } });
  });
  expect(showConfirmation).toHaveBeenCalledWith(
    'Byta protokollmall?',
    expect.stringContaining('ersätts'),
    'Byt mall',
    'Avbryt',
    'info',
    'info'
  );
  expect(template().value).toBe('external_inspection');
  expect(screen.getByDisplayValue('Ålderskontroll')).toBeTruthy();

  await act(async () => {
    fireEvent.change(template(), { target: { value: 'internal_inspection' } });
  });
  expect(template().value).toBe('internal_inspection');
  expect(screen.queryByDisplayValue('Ålderskontroll')).toBeNull();
  expect(screen.getByDisplayValue('Belastningsregistret')).toBeTruthy();
  expect(screen.getByLabelText('Verksamhetens namn')).toBeTruthy();
  expect(screen.queryByLabelText('Antal gäster')).toBeNull();
  // The action points are not the template's; they stay.
  expect(screen.getByDisplayValue('Sätt upp skylt om åldersgräns')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    expect.objectContaining({
      create: expect.arrayContaining([{ type: 'INTERNAL', title: 'Kronofogden' }]),
      remove: ['m1', 'm2'],
    }),
    nothing,
    nothing,
  ]);
  expect(saveSupportInvestigation).toHaveBeenCalledWith(
    ERRAND_ID,
    '2281',
    'inv-1',
    expect.objectContaining({ version: 3, type: 'internal_inspection', title: 'Inre tillsyn' })
  );
  expect(saveSupportInvestigationJsonParameter).toHaveBeenCalledWith(
    ERRAND_ID,
    '2281',
    'inv-1',
    'aot_internal_inspection_protocol',
    expect.objectContaining({ schemaId: '2281_aot_internal_inspection_protocol_2.0' })
  );
  expect(deleteSupportInvestigationJsonParameter).toHaveBeenCalledWith(
    ERRAND_ID,
    '2281',
    'inv-1',
    'aot_external_inspection_protocol'
  );
});

test('clicking the chosen result again keeps it, since a result cannot be taken back', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  fireEvent.click(screen.getByRole('button', { name: 'Godkänt', pressed: true }));
  expect(screen.getByRole('button', { name: 'Godkänt', pressed: true })).toBeTruthy();
  expect(screen.getByText('1 av 2 bedömda - 0 brister')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(false);
});

test('a failed save keeps what the handler wrote and answers false', async () => {
  vi.mocked(saveSupportMeasures).mockRejectedValueOnce(new Error('nope'));
  mount();
  await screen.findByDisplayValue('Ålderskontroll');
  fireEvent.change(screen.getAllByPlaceholderText('Notering om Ålderskontroll…')[0], {
    target: { value: 'skrivet men osparat' },
  });

  await act(async () => {
    expect(await saver()()).toBe(false);
  });

  expect(screen.getByDisplayValue('skrivet men osparat')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(true);
  expect(getSupportMeasures).toHaveBeenCalledTimes(1);
});

test('a failed investigation save does not write the measures again', async () => {
  vi.mocked(saveSupportInvestigationJsonParameter).mockRejectedValueOnce(new Error('nope'));
  mount();
  await screen.findByDisplayValue('Ålderskontroll');
  fireEvent.click(screen.getByRole('button', { name: 'Lägg till kontrollpunkt' }));
  fireEvent.change(screen.getByLabelText('Kontrollpunkt 3'), { target: { value: 'Ny punkt' } });
  fireEvent.change(screen.getByLabelText('Antal gäster'), { target: { value: '120' } });

  // The measures were written, so the server now holds the new one.
  vi.mocked(getSupportMeasures).mockResolvedValue([
    ...measures,
    { id: 'm3', type: 'INTERNAL', title: 'Ny punkt', attachments: [], created: '2026-10-14T09:00:00Z' },
  ]);
  await act(async () => {
    expect(await saver()()).toBe(false);
  });

  expect(saveSupportMeasures).toHaveBeenCalledWith(ERRAND_ID, '2281', [
    { create: [{ type: 'INTERNAL', title: 'Ny punkt' }], update: [], remove: [] },
    nothing,
    nothing,
  ]);
  expect(screen.getAllByDisplayValue('Ny punkt')).toHaveLength(1);
  expect(screen.getByDisplayValue('120')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBe(true);

  await act(async () => {
    expect(await saver()()).toBe(true);
  });

  expect(saveSupportMeasures).toHaveBeenLastCalledWith(ERRAND_ID, '2281', [nothing, nothing, nothing]);
  expect(saveSupportInvestigationJsonParameter).toHaveBeenCalledTimes(2);
  expect(screen.getAllByDisplayValue('Ny punkt')).toHaveLength(1);
});

test('an uploaded photo shows on the card as soon as the service answers', async () => {
  const photo = { id: 'a1', fileName: 'bar.jpg', mimeType: 'image/jpeg' };
  vi.mocked(uploadSupportMeasureAttachment).mockResolvedValue({ ...measures[0], attachments: [photo] });
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  const file = new File(['x'], 'bar.jpg', { type: 'image/jpeg' });
  const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
  await act(async () => {
    fireEvent.change(inputs[0], { target: { files: [file] } });
  });

  expect(uploadSupportMeasureAttachment).toHaveBeenCalledWith(ERRAND_ID, '2281', 'm1', file);
  expect(await screen.findByText('bar.jpg')).toBeTruthy();
  expect(state().unsavedTabs.investigation).toBeFalsy();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Ta bort bar.jpg' }));
  });
  expect(unlinkSupportMeasureAttachment).toHaveBeenCalledWith(ERRAND_ID, '2281', 'm1', 'a1');
  expect(screen.queryByText('bar.jpg')).toBeNull();
});

test('an errand no one can write to is left as it is saved, with nothing seeded to save', async () => {
  vi.mocked(getSupportMeasures).mockResolvedValue([]);
  vi.mocked(getSupportInvestigation).mockResolvedValue(undefined);
  useSupportStore.setState({ supportErrand: inspectionErrand('EXTERNAL_INSPECTION') as never });
  render(<InspectionProtocol writable={false} setHasContent={vi.fn()} />);

  expect(await screen.findByText('Yttre tillsyn')).toBeTruthy();
  expect(screen.queryByDisplayValue('Nykterhet (3:5, 3:8, 8:20)')).toBeNull();
  expect(state().unsavedTabs.investigation).toBeFalsy();
});

test('is read only when the tab is not writable', async () => {
  render(<InspectionProtocol writable={false} setHasContent={vi.fn()} />);
  await screen.findByDisplayValue('Ålderskontroll');

  expect(template().disabled).toBe(true);
  expect((screen.getAllByRole('button', { name: 'Brist' })[0] as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getAllByPlaceholderText('Notering om Ålderskontroll…')[0] as HTMLTextAreaElement).disabled).toBe(true);
  expect((screen.getByLabelText('Antal gäster') as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText('Åtgärdspunkt 1') as HTMLInputElement).disabled).toBe(true);
});

test('the protocol is rendered from the saved answers and control points, and filed on the errand', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  expect(screen.getByDisplayValue('Anna Andersson, handläggare')).toBeTruthy();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Skapa tillsynsprotokoll' }));
  });

  expect(renderTemplatePdf).toHaveBeenCalledTimes(1);
  const [identifier, parameters] = vi.mocked(renderTemplatePdf).mock.calls[0];
  expect(identifier).toBe('aot-external-inspection-protocol');
  expect(parameters).toMatchObject({
    caseNumber: 'AOT-26100063',
    permitHolderName: 'Exempel AB',
    visitClosed: 'true',
    visitInPremises: '',
    coordinatedPolice: '',
    guestCount: '80',
    inspector1NameAndTitle: 'Anna Andersson, handläggare',
    measures: [
      { title: 'Ålderskontroll', noRemark: '', remark: '' },
      { title: 'Serveringstider följs', noRemark: 'X', remark: '', comment: 'Stängde 01:00' },
    ],
  });
  const [, , attachments] = vi.mocked(saveSupportAttachments).mock.calls[0];
  expect((attachments[0].file as unknown as File[])[0].name).toMatch(
    /^Tillsynsprotokoll AOT-26100063 \d{4}-\d{2}-\d{2}\.pdf$/
  );
  expect(getSupportAttachments).toHaveBeenCalled();
});

test('a protocol for premises in Timrå is rendered from Timrås own copy of the template', async () => {
  useSupportStore.setState({
    supportErrand: {
      ...state().supportErrand,
      parameters: [{ key: 'premisesMunicipalityId', values: ['2262'] }],
    } as never,
  });
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Skapa tillsynsprotokoll' }));
  });

  expect(vi.mocked(renderTemplatePdf).mock.calls[0][2]).toBe('2262');
});

test('a protocol for an errand without a municipality is rendered as before, in the drakens own', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Skapa tillsynsprotokoll' }));
  });

  expect(vi.mocked(renderTemplatePdf).mock.calls[0][2]).toBeUndefined();
});

test('the observations of a deficient area are marked under it in the protocol', async () => {
  vi.mocked(getSupportMeasures).mockResolvedValue([
    ...measures,
    { id: 'o1', type: 'OBSERVATION', title: 'Toaletter', result: 'NOT_COMPLETED', resultText: 'Vomit|Smoking' },
  ]);
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Skapa tillsynsprotokoll' }));
  });

  expect(vi.mocked(renderTemplatePdf).mock.calls[0][1]).toMatchObject({
    observationVomitToilets: 'X',
    observationSmokingToilets: 'X',
    observationVomitIndoor: '',
    observationGlassBreakageToilets: '',
  });
});

test('the protocol cannot be generated while a result, a note, an answer or an action point is unsaved', async () => {
  mount();
  await screen.findByDisplayValue('Ålderskontroll');

  fireEvent.change(screen.getByLabelText('Antal gäster'), { target: { value: '120' } });

  expect((screen.getByRole('button', { name: 'Skapa tillsynsprotokoll' }) as HTMLButtonElement).disabled).toBe(true);
});
