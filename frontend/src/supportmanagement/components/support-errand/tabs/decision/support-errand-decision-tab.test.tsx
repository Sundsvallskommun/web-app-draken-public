// @vitest-environment jsdom
import { renderTemplatePdf } from '@common/services/template-render-service';
import { emptyUser } from '@common/services/user-service';
import { useConfigStore, useMetadataStore, useSupportStore, useUserStore } from '@stores/index';
import { getSupportActionErrandOrigin } from '@supportmanagement/services/support-action-errand-service';
import { saveSupportAttachments } from '@supportmanagement/services/support-attachment-service';
import {
  createSupportDecision,
  getSupportDecisions,
  saveSupportDecisionJsonParameter,
  SUPPORT_DECISION_ROLE_KEYS,
  type SupportDecision,
  updateSupportDecision,
} from '@supportmanagement/services/support-decision-service';
import type { SupportErrand } from '@supportmanagement/services/support-errand-service';
import { getSupportInvestigation } from '@supportmanagement/services/support-investigation-service';
import { objectAt } from '@supportmanagement/services/support-json-parameter-service';
import type { SupportMetadata } from '@supportmanagement/services/support-metadata-service';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { mockEnv } from '../../../../../tests/mock-env';
import { SupportErrandDecisionTab } from './support-errand-decision-tab';

// The form is under test; the basis above it and the premises lookup have tests of their own, but the
// basis renders the fields the tab hands it for its sections, so the mock hands those through.
// Latest is 2.0; saved fixtures keep their own version.
vi.mock('@common/components/json/utils/schema-utils', () => ({
  getLatestRjsfSchema: vi.fn(async (municipalityId: string, name: string) => ({
    schemaId: `${municipalityId}_${name}_2.0`,
  })),
}));

vi.mock('./support-errand-decision-basis.component', () => ({
  SupportErrandDecisionBasis: ({
    servingPremisesHandling,
    servingHoursHandling,
    servingHandling,
  }: {
    servingPremisesHandling?: ReactNode;
    servingHoursHandling?: ReactNode;
    servingHandling?: ReactNode;
  }) => (
    <>
      {servingPremisesHandling}
      {servingHoursHandling}
      {servingHandling}
    </>
  ),
}));
vi.mock('@common/components/template-preview/template-pdf-preview.component', () => ({
  TemplatePdfPreview: () => null,
}));
vi.mock('@supportmanagement/components/premises/use-decision-premises', () => ({
  useDecisionPremises: () => ({ decided: undefined }),
}));
vi.mock('@supportmanagement/services/support-decision-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supportmanagement/services/support-decision-service')>()),
  getSupportDecisions: vi.fn(),
  createSupportDecision: vi.fn(),
  updateSupportDecision: vi.fn(),
  saveSupportDecisionJsonParameter: vi.fn(),
}));

vi.mock('@supportmanagement/services/support-investigation-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supportmanagement/services/support-investigation-service')>()),
  getSupportInvestigation: vi.fn(),
}));
vi.mock('@supportmanagement/services/support-action-errand-service', () => ({
  inspectionErrandIdOf: () => 'inspection-1',
  getSupportActionErrandOrigin: vi.fn(),
}));
vi.mock('@common/services/template-render-service', () => ({ renderTemplatePdf: vi.fn() }));
vi.mock('@supportmanagement/services/support-attachment-service', () => ({ saveSupportAttachments: vi.fn() }));

const toast = vi.hoisted(() => vi.fn());
vi.mock('@sk-web-gui/react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSnackbar: () => toast,
}));

// Without an i18n instance `t` hands back the key, so the roles are their keys here.
const [HANDLAGGARE, UTSKOTTET] = SUPPORT_DECISION_ROLE_KEYS;
const APPROVAL = 'APPROVAL';

const errand = {
  id: 'errand-id',
  errandNumber: mockEnv.mockErrandNumber,
  process: { processKey: 'alcohol-serving', currentActivityId: 'decision_phase' },
} as unknown as SupportErrand;

const SCHEMA_NAME = 'aot_alcohol_serving_permit_application_permanent_serving';
const PERMANENT_LABELS = [
  { classification: 'CATEGORY', resourceName: 'ALCOHOL' },
  { classification: 'TYPE', resourceName: 'SERVING_PERMIT_APPLICATION', displayName: 'Serveringstillstånd' },
  { classification: 'SUBTYPE', resourceName: 'PERMANENT_SERVING' },
];

/** A permanent serving application for the public only, as the citizen filed it. */
const permanentErrand = (): SupportErrand =>
  ({
    ...errand,
    labels: PERMANENT_LABELS,
    jsonParameters: [
      {
        key: SCHEMA_NAME,
        schemaId: `${SCHEMA_NAME}-id`,
        value: {
          servingAudience: 'PUBLIC',
          publicServingHoursIndoor: { from: '11:00:00', to: '01:00:00' },
          beverages: ['STRONG_BEER', 'WINE'],
        },
      },
    ],
  } as unknown as SupportErrand);

const input = (name: string) => document.querySelector(`[data-cy="decision-${name}"]`) as HTMLInputElement;
const sentJson = () => vi.mocked(saveSupportDecisionJsonParameter).mock.calls[0][4];

const select = (name: string) => document.querySelector(`[data-cy="decision-${name}"]`) as HTMLSelectElement;
const unsavedHint = () => document.querySelector('[data-cy="decision-unsaved"]');
const awaitsOutcomeHint = () => document.querySelector('[data-cy="decision-awaits-outcome"]');
const saveTheTab = () => useSupportStore.getState().tabSavers['decision']();

/** What a printed permit is not saved without (see the test on it below). */
const fillWhatTheCertificatePrints = () => {
  fireEvent.change(select('outcome'), { target: { value: APPROVAL } });
  fireEvent.change(select('issued-on'), { target: { value: '2026-10-20' } });
  fireEvent.change(select('premises-phone'), { target: { value: mockEnv.mockPhoneNumber } });
  fireEvent.change(select('serving-area'), { target: { value: 'Matsalen' } });
  fireEvent.change(select('valid-from'), { target: { value: '2026-11-01' } });
};

const renderTab = async () => {
  const setUnsaved = vi.fn();
  render(<SupportErrandDecisionTab setUnsaved={setUnsaved} setHasContent={vi.fn()} writable />);
  await waitFor(() => expect(select('role')).toBeTruthy());
  return setUnsaved;
};

beforeEach(() => {
  toast.mockReset();
  vi.mocked(getSupportDecisions).mockReset().mockResolvedValue([]);
  vi.mocked(getSupportInvestigation).mockReset().mockResolvedValue(undefined);
  vi.mocked(getSupportActionErrandOrigin).mockReset().mockResolvedValue({});
  vi.mocked(renderTemplatePdf).mockReset().mockResolvedValue('cGRm');
  vi.mocked(saveSupportAttachments).mockReset().mockResolvedValue([]);
  vi.mocked(createSupportDecision)
    .mockReset()
    .mockResolvedValue({ id: 'decision-1', status: 'DRAFT' } as never);
  vi.mocked(saveSupportDecisionJsonParameter)
    .mockReset()
    .mockResolvedValue({ id: 'decision-1', status: 'DRAFT' } as never);
  useConfigStore.setState({ municipalityId: '2281' });
  useMetadataStore.setState({
    supportMetadata: {
      namespace: 'AOT',
      decisionOutcomes: [{ name: APPROVAL, displayName: 'Bifall' }],
    } as SupportMetadata,
  });
  useSupportStore.setState({ supportErrand: errand, activeTabKey: 'decision', tabSavers: {} });
  useUserStore.setState({
    user: { ...emptyUser, permissions: { ...emptyUser.permissions, canEditSupportManagement: true } },
  });
});

afterEach(cleanup);

test('the decision maker starts as handläggare, and the tab is saved from the sidebar', async () => {
  const setUnsaved = await renderTab();

  expect(select('role').value).toBe(HANDLAGGARE);
  expect(unsavedHint()).toBeNull();
  expect(setUnsaved).toHaveBeenLastCalledWith(false);

  // Nothing is edited, so saving the errand has nothing to do here.
  await expect(saveTheTab()).resolves.toBe(true);
  expect(createSupportDecision).not.toHaveBeenCalled();
});

test('a draft without an outcome is kept in the form, since the service cannot create one', async () => {
  await renderTab();

  fireEvent.change(select('role'), { target: { value: UTSKOTTET } });
  expect(unsavedHint()).toBeTruthy();
  expect(awaitsOutcomeHint()).toBeTruthy();

  await expect(saveTheTab()).resolves.toBe(true);
  expect(createSupportDecision).not.toHaveBeenCalled();
});

test('a draft is saved as soon as an outcome is chosen, however incomplete it is otherwise', async () => {
  await renderTab();

  fireEvent.change(select('role'), { target: { value: UTSKOTTET } });
  fireEvent.change(select('outcome'), { target: { value: APPROVAL } });
  expect(awaitsOutcomeHint()).toBeNull();

  await expect(saveTheTab()).resolves.toBe(true);
  const sent = vi.mocked(createSupportDecision).mock.calls[0][2];
  expect(sent).toMatchObject({ decidedByRole: UTSKOTTET, outcome: APPROVAL });
});

const ACTION_ERRAND_LABELS = [
  { classification: 'CATEGORY', resourceName: 'INSPECTION' },
  { classification: 'TYPE', resourceName: 'MEASURES', displayName: 'Åtgärder' },
];

const actionErrand = (): SupportErrand =>
  ({
    ...errand,
    labels: ACTION_ERRAND_LABELS,
    process: { processKey: 'action-errand', currentActivityId: 'decision_phase' },
  } as unknown as SupportErrand);

const offeredOutcomes = (): string[] => [...select('outcome').options].map((option) => option.value).filter(Boolean);

const everyOutcomeIsRegistered = () =>
  useMetadataStore.setState({
    supportMetadata: {
      namespace: 'AOT',
      decisionOutcomes: [
        { name: APPROVAL, displayName: 'Bifall' },
        { name: 'APPROVAL_WITH_CONDITIONS', displayName: 'Bifall med villkor' },
        { name: 'REJECTED', displayName: 'Avslag' },
        { name: 'INADMISSIBLE', displayName: 'Ärendet avvisas' },
        { name: 'DISMISSED', displayName: 'Ärendet avskrivs' },
        { name: 'REPRIMAND', displayName: 'Erinran' },
        { name: 'WARNING', displayName: 'Varning' },
        { name: 'REVOCATION', displayName: 'Återkallelse' },
        { name: 'NO_ACTION', displayName: 'Ingen åtgärd' },
      ],
    } as SupportMetadata,
  });

test('an action errand is offered the four outcomes its process knows, and an application the five it knows', async () => {
  everyOutcomeIsRegistered();
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  expect(offeredOutcomes()).toEqual(['REPRIMAND', 'WARNING', 'REVOCATION', 'NO_ACTION']);

  cleanup();
  useSupportStore.setState({ supportErrand: permanentErrand() });
  await renderTab();

  expect(offeredOutcomes()).toEqual([APPROVAL, 'REJECTED', 'INADMISSIBLE', 'DISMISSED']);
});

test('the delegation point is saved with the decision and read back from it', async () => {
  everyOutcomeIsRegistered();
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  fireEvent.change(select('outcome'), { target: { value: 'WARNING' } });
  fireEvent.change(input('delegation'), { target: { value: 'A 4.2' } });

  await expect(saveTheTab()).resolves.toBe(true);
  expect(vi.mocked(createSupportDecision).mock.calls[0][2]).toMatchObject({
    outcome: 'WARNING',
    delegationReference: 'A 4.2',
  });

  cleanup();
  vi.mocked(getSupportDecisions).mockResolvedValue([
    { id: 'decision-1', status: 'DRAFT', outcome: 'WARNING', delegationReference: 'A 4.2' } as SupportDecision,
  ]);
  await renderTab();

  expect(input('delegation').value).toBe('A 4.2');
});

const investigationWithExaminations = () => ({
  id: 'investigation-1',
  summary: 'att meddela varning',
  sections: [
    { id: 's1', sectionKey: 'established_faults', text: '<p>Alderskontroll saknades.</p>' },
    { id: 's2', sectionKey: 'permit_holder_statement', text: '<p>Nyanstalld personal.</p>' },
    { id: 's3', sectionKey: 'assessment', text: '<p>Bristen ar inte upprepad.</p>' },
  ],
});

test('a sanction asks for the paragraphs the decision document prints, and an application does not', async () => {
  everyOutcomeIsRegistered();
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  expect(input('justification-deficiencies')).toBeNull();

  fireEvent.change(select('outcome'), { target: { value: 'WARNING' } });

  expect(input('justification-deficiencies')).toBeTruthy();
  expect(input('justification-statement')).toBeTruthy();
  expect(input('justification-outcome')).toBeTruthy();
  expect(input('outcome-text')).toBeTruthy();
  expect(input('permit-type')).toBeTruthy();
  // The one justification an application writes is replaced by the three, not shown beside them.
  expect(input('justification')).toBeNull();

  fireEvent.change(select('outcome'), { target: { value: 'NO_ACTION' } });
  expect(input('justification-deficiencies')).toBeNull();
});

test('the paragraphs start from the investigation and are saved as the handler leaves them', async () => {
  everyOutcomeIsRegistered();
  vi.mocked(getSupportInvestigation).mockResolvedValue(investigationWithExaminations() as never);
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  fireEvent.change(select('outcome'), { target: { value: 'WARNING' } });

  expect(input('justification-deficiencies').value).toBe('Alderskontroll saknades.');
  expect(input('justification-statement').value).toBe('Nyanstalld personal.');
  expect(input('justification-outcome').value).toBe('Bristen ar inte upprepad.');

  fireEvent.change(input('justification-outcome'), { target: { value: 'Bristen ar upprepad.' } });

  await expect(saveTheTab()).resolves.toBe(true);
  expect(objectAt(sentJson().value.decision)).toMatchObject({
    justificationDeficiencies: 'Alderskontroll saknades.',
    justificationStatement: 'Nyanstalld personal.',
    justificationOutcome: 'Bristen ar upprepad.',
  });
});

test('the permit starts from what the inspection points at and can be written by hand', async () => {
  everyOutcomeIsRegistered();
  vi.mocked(getSupportActionErrandOrigin).mockResolvedValue({
    inspectionErrandNumber: 'AOT-26110188',
    inspectionDate: '2026-11-04',
    permitType: 'Stadigvarande servering',
    permitErrandNumber: 'AOT-26100111',
  });
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  fireEvent.change(select('outcome'), { target: { value: 'WARNING' } });
  await waitFor(() => expect(input('permit-type').value).toBe('Stadigvarande servering'));
  expect(input('permit-case-number').value).toBe('AOT-26100111');

  fireEvent.change(input('permit-type'), { target: { value: 'Tobaksforsaljning' } });

  await expect(saveTheTab()).resolves.toBe(true);
  expect(sentJson().value.permit).toEqual({ type: 'Tobaksforsaljning', caseNumber: 'AOT-26100111' });
  expect(sentJson().value.inspection).toEqual({ date: '2026-11-04', caseNumber: 'AOT-26110188' });
});

test('the document is filed on the errand once the decision has been concluded', async () => {
  everyOutcomeIsRegistered();
  vi.mocked(renderTemplatePdf).mockResolvedValue('cGRm');
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  fireEvent.change(select('outcome'), { target: { value: 'NO_ACTION' } });
  await useSupportStore.getState().decisionDocumentFiler?.();

  expect(renderTemplatePdf).toHaveBeenCalledWith(
    'action-errand-closed',
    expect.objectContaining({ caseNumber: mockEnv.mockErrandNumber })
  );
  const filed = vi.mocked(saveSupportAttachments).mock.calls[0];
  expect(filed[0]).toBe('errand-id');
  expect((filed[2][0].file as unknown as File[])[0].name).toBe(`Beslut ${mockEnv.mockErrandNumber}.pdf`);
});

test('another decision maker is an unsaved change', async () => {
  const setUnsaved = await renderTab();

  fireEvent.change(select('role'), { target: { value: UTSKOTTET } });

  expect(select('role').value).toBe(UTSKOTTET);
  expect(unsavedHint()).toBeTruthy();
  expect(setUnsaved).toHaveBeenLastCalledWith(true);
});

test('the decided beverages and hours start from the application, and an edit is an unsaved change', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  const setUnsaved = await renderTab();

  expect(input('beverages-STRONG_BEER').checked).toBe(true);
  expect(input('beverages-SPIRITS').checked).toBe(false);
  expect(input('serving-hours-indoorPublic-from').value).toBe('11:00');
  expect(input('serving-hours-indoorPublic-to').value).toBe('01:00');
  expect(input('serving-hours-outdoorPublic-from').value).toBe('');
  // The public only was applied for.
  expect(input('serving-hours-indoorPrivate-from')).toBeNull();
  expect(setUnsaved).toHaveBeenLastCalledWith(false);

  fireEvent.click(input('beverages-STRONG_BEER'));

  expect(input('beverages-STRONG_BEER').checked).toBe(false);
  expect(unsavedHint()).toBeTruthy();
  expect(setUnsaved).toHaveBeenLastCalledWith(true);
});

test('a half-filled serving time is not saved', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  await renderTab();
  fillWhatTheCertificatePrints();

  fireEvent.change(input('serving-hours-outdoorPublic-from'), { target: { value: '12:00' } });

  expect(document.querySelector('[data-cy="decision-serving-hours"]')?.textContent).toContain(
    'common:decision.scope.serving_hours.half_filled'
  );
  await expect(saveTheTab()).resolves.toBe(false);
  expect(createSupportDecision).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'error', message: 'common:decision.scope.serving_hours.half_filled' })
  );

  fireEvent.change(input('serving-hours-outdoorPublic-to'), { target: { value: '22:00' } });

  await expect(saveTheTab()).resolves.toBe(true);
});

test('saving writes the decision, then what it says of the permit as its JSON', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  await renderTab();
  fillWhatTheCertificatePrints();
  fireEvent.click(input('beverages-WINE'));
  fireEvent.change(input('serving-hours-indoorPublic-to'), { target: { value: '00:00' } });

  await expect(saveTheTab()).resolves.toBe(true);

  expect(vi.mocked(createSupportDecision).mock.calls[0][2]).not.toHaveProperty('parameters');
  expect(saveSupportDecisionJsonParameter).toHaveBeenCalledWith(
    'errand-id',
    '2281',
    'decision-1',
    'aot_alcohol_decision',
    {
      schemaId: '2281_aot_alcohol_decision_2.0',
      value: expect.objectContaining({
        servingPermitType: 'PERMANENT_SERVING',
        beverages: ['STRONG_BEER'],
        servingHours: [{ audience: 'PUBLIC', location: 'INDOOR', from: '11:00', to: '00:00' }],
        servingArea: { description: 'Matsalen' },
      }),
    }
  );
  expect(sentJson().value).toMatchObject({ decision: { executionDate: '2026-10-20', validFrom: '2026-11-01' } });
});

test('a preparation is offered among the beverages and saved with them', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  await renderTab();
  fillWhatTheCertificatePrints();

  expect(input('beverages-ALCOHOLIC_BEVERAGE_LIKE_PREPARATIONS').checked).toBe(false);

  fireEvent.click(input('beverages-ALCOHOLIC_BEVERAGE_LIKE_PREPARATIONS'));
  fireEvent.change(input('serving-hours-indoorPublic-to'), { target: { value: '00:00' } });

  await expect(saveTheTab()).resolves.toBe(true);

  expect(sentJson().value).toMatchObject({
    beverages: expect.arrayContaining(['STRONG_BEER', 'WINE', 'ALCOHOLIC_BEVERAGE_LIKE_PREPARATIONS']),
  });
});

test('the att-satser start from the investigation, and an edit is saved on the decision alone', async () => {
  vi.mocked(getSupportInvestigation).mockResolvedValue({ summary: '<p>att bevilja</p><p>att servera</p>' } as never);
  await renderTab();
  await waitFor(() => expect(input('clauses').value).toBe('att bevilja\natt servera'));

  fireEvent.change(select('outcome'), { target: { value: APPROVAL } });
  fireEvent.change(input('clauses'), { target: { value: 'att bevilja' } });
  await expect(saveTheTab()).resolves.toBe(true);

  expect(sentJson().value).toMatchObject({ decision: { clauses: 'att bevilja' } });
});

test('the att-satser prefill shows the text as typed, without entities or blank lines', async () => {
  vi.mocked(getSupportInvestigation).mockResolvedValue({
    summary: '<p>att bevilja Bar &amp; Kök AB tillstånd</p><p><br></p><p>att servera &lt; 15 % &gt;</p>',
  } as never);
  await renderTab();

  await waitFor(() => expect(input('clauses').value).toBe('att bevilja Bar & Kök AB tillstånd\natt servera < 15 % >'));
});

test('the tab still opens when the investigation cannot be read', async () => {
  vi.mocked(getSupportInvestigation).mockRejectedValue(new Error('no investigation'));
  await renderTab();

  expect(input('clauses').value).toBe('');
});

test('saving again after a failed JSON write updates the new decision, and keeps what was written', async () => {
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockResolvedValue({ id: 'decision-1', status: 'DRAFT' } as never);
  vi.mocked(saveSupportDecisionJsonParameter).mockRejectedValueOnce(new Error('json write failed'));
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  await renderTab();
  fillWhatTheCertificatePrints();

  await expect(saveTheTab()).resolves.toBe(false);
  expect(select('serving-area').value).toBe('Matsalen');

  await expect(saveTheTab()).resolves.toBe(true);
  expect(createSupportDecision).toHaveBeenCalledTimes(1);
  expect(updateSupportDecision).toHaveBeenCalledWith(
    'errand-id',
    '2281',
    'decision-1',
    expect.objectContaining({ outcome: APPROVAL })
  );
});

test('a decision saved against an older schema version stays on that version, though a newer one is published', async () => {
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockResolvedValue({ id: 'decision-id', status: 'DRAFT' } as never);
  vi.mocked(getSupportDecisions).mockResolvedValue([
    {
      id: 'decision-id',
      status: 'DRAFT',
      outcome: APPROVAL,
      version: 1,
      jsonParameters: [{ key: 'aot_alcohol_decision', schemaId: '2281_aot_alcohol_decision_1.0', value: {} }],
    } as SupportDecision,
  ]);
  await renderTab();

  fireEvent.change(input('clauses'), { target: { value: 'att bevilja' } });
  await expect(saveTheTab()).resolves.toBe(true);

  expect(sentJson().schemaId).toBe('2281_aot_alcohol_decision_1.0');
});

/**
 * A decision whose own fields are what a save would write, title and permit type included, so that only what it
 * says of the permit is left to edit. Without an i18n instance the title is the key the tab asks for.
 */
const savedServingDecision = (): SupportDecision =>
  ({
    id: 'decision-1',
    status: 'DRAFT',
    outcome: APPROVAL,
    type: 'SERVERINGSTILLSTAND',
    title: 'common:decision.title_for',
    decidedByRole: HANDLAGGARE,
    version: 6,
    jsonParameters: [
      {
        key: 'aot_alcohol_decision',
        schemaId: '2281_aot_alcohol_decision_1.0',
        value: { beverages: ['STRONG_BEER'], categoryCode: '21' },
      },
    ],
  } as SupportDecision);

test('a change to what the permit says is written as JSON alone, leaving the decision as it is', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  vi.mocked(getSupportDecisions).mockResolvedValue([savedServingDecision()]);
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockResolvedValue(savedServingDecision() as never);
  await renderTab();

  await waitFor(() => expect(input('beverages-STRONG_BEER').checked).toBe(true));

  fireEvent.click(input('beverages-WINE'));

  await expect(saveTheTab()).resolves.toBe(true);
  expect(updateSupportDecision).not.toHaveBeenCalled();
  expect(createSupportDecision).not.toHaveBeenCalled();
  expect(sentJson().value).toMatchObject({
    beverages: expect.arrayContaining(['STRONG_BEER', 'WINE']),
    categoryCode: '21',
  });
});

test('a decision the errand has since renamed is written along with the JSON', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  vi.mocked(getSupportDecisions).mockResolvedValue([
    { ...savedServingDecision(), title: 'Beslut om tillsyn' } as SupportDecision,
  ]);
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockResolvedValue(savedServingDecision() as never);
  await renderTab();

  await waitFor(() => expect(input('beverages-STRONG_BEER').checked).toBe(true));

  fireEvent.click(input('beverages-WINE'));

  await expect(saveTheTab()).resolves.toBe(true);
  expect(updateSupportDecision).toHaveBeenCalledWith(
    'errand-id',
    '2281',
    'decision-1',
    expect.objectContaining({ title: 'common:decision.title_for', type: 'SERVERINGSTILLSTAND' })
  );
});

test('a save that arrives while one is out waits for it instead of racing it for the version', async () => {
  let letTheWriteFinish = () => {};
  const held = new Promise<SupportDecision>((resolve) => {
    letTheWriteFinish = () => resolve(savedServingDecision());
  });
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  vi.mocked(getSupportDecisions).mockResolvedValue([savedServingDecision()]);
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockReturnValue(held as never);
  await renderTab();

  await waitFor(() => expect(input('beverages-STRONG_BEER').checked).toBe(true));

  fireEvent.change(select('role'), { target: { value: UTSKOTTET } });
  const saves = Promise.all([saveTheTab(), saveTheTab()]);

  // The first write is still out, so the second save has written nothing of its own yet.
  expect(updateSupportDecision).toHaveBeenCalledTimes(1);

  letTheWriteFinish();
  await expect(saves).resolves.toEqual([true, true]);
});

test('a change made while the first write is out is written by the save that waited for it', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  vi.mocked(getSupportDecisions).mockResolvedValue([savedServingDecision()]);
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockResolvedValue(savedServingDecision() as never);
  vi.mocked(saveSupportDecisionJsonParameter).mockResolvedValue(savedServingDecision() as never);
  await renderTab();

  await waitFor(() => expect(input('beverages-STRONG_BEER').checked).toBe(true));

  fireEvent.click(input('beverages-WINE'));
  const first = saveTheTab();
  fireEvent.change(select('role'), { target: { value: UTSKOTTET } });
  const second = saveTheTab();

  await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
  expect(updateSupportDecision).toHaveBeenCalledWith(
    'errand-id',
    '2281',
    'decision-1',
    expect.objectContaining({ decidedByRole: UTSKOTTET })
  );
});

test('a saved decision fills the fields instead of the application, an empty value included', async () => {
  useSupportStore.setState({ supportErrand: permanentErrand(), activeTabKey: 'decision' });
  vi.mocked(getSupportDecisions).mockResolvedValue([
    {
      id: 'decision-id',
      status: 'DRAFT',
      outcome: APPROVAL,
      version: 1,
      jsonParameters: [
        {
          key: 'aot_alcohol_decision',
          schemaId: '2281_aot_alcohol_decision_1.0',
          value: {
            beverages: [],
            servingHours: [{ audience: 'PUBLIC', location: 'INDOOR', from: '10:00', to: '23:00' }],
          },
        },
      ],
    } as SupportDecision,
  ]);
  const setUnsaved = await renderTab();

  await waitFor(() => expect(input('serving-hours-indoorPublic-from').value).toBe('10:00'));
  expect(input('beverages-STRONG_BEER').checked).toBe(false);
  expect(input('beverages-WINE').checked).toBe(false);
  expect(input('serving-hours-indoorPublic-to').value).toBe('23:00');
  // The decision has hours, and none for this slot.
  expect(input('serving-hours-outdoorPublic-from').value).toBe('');
  expect(setUnsaved).toHaveBeenLastCalledWith(false);
});

test('a permit without beverages or hours to decide shows no such fields', async () => {
  useSupportStore.setState({
    supportErrand: { ...errand, process: { processKey: 'tobacco-sales' } } as unknown as SupportErrand,
    activeTabKey: 'decision',
  });
  await renderTab();

  expect(document.querySelector('[data-cy="decision-beverages"]')).toBeNull();
  expect(document.querySelector('[data-cy="decision-serving-hours"]')).toBeNull();
});

// The process issues and sends the permit certificate; filing a second copy from the browser would put two
// documents that can disagree on the same errand.
test('concluding a permit decision files no document of its own', async () => {
  await renderTab();

  fillWhatTheCertificatePrints();
  await useSupportStore.getState().decisionDocumentFiler?.();

  expect(saveSupportAttachments).not.toHaveBeenCalled();
});

test('the inspection the decision was written for survives a save that cannot read it again', async () => {
  everyOutcomeIsRegistered();
  vi.mocked(updateSupportDecision)
    .mockReset()
    .mockResolvedValue({ id: 'decision-id', status: 'DRAFT' } as never);
  vi.mocked(getSupportDecisions).mockResolvedValue([
    {
      id: 'decision-id',
      status: 'DRAFT',
      outcome: 'WARNING',
      version: 1,
      jsonParameters: [
        {
          key: 'aot_action_errand_decision',
          schemaId: '2281_aot_action_errand_decision_1.0',
          value: { inspection: { date: '2026-11-04', caseNumber: 'AOT-26110188' } },
        },
      ],
    } as SupportDecision,
  ]);
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  fireEvent.change(input('clauses'), { target: { value: 'att meddela varning' } });
  await expect(saveTheTab()).resolves.toBe(true);

  expect(sentJson().value.inspection).toEqual({ date: '2026-11-04', caseNumber: 'AOT-26110188' });
});

test('an action errand states the premises of the permit it answers, and asks the handler for none', async () => {
  // Its decision assigns no restaurant number, and the schema of its JSON keeps none, so there is nothing to pick:
  // the premises are read off the permit errand and written as the address the document states.
  vi.mocked(getSupportActionErrandOrigin).mockResolvedValue({
    premisesName: 'Testkrogen',
    premisesAddress: {
      street: mockEnv.mockCompanyAddress.street,
      postalCode: mockEnv.mockCompanyAddress.postalCode,
      city: mockEnv.mockCompanyAddress.city,
    },
  });
  vi.mocked(getSupportDecisions).mockResolvedValue([
    {
      id: 'decision-id',
      status: 'DRAFT',
      outcome: 'WARNING',
      version: 1,
      jsonParameters: [
        { key: 'aot_action_errand_decision', schemaId: '2281_aot_action_errand_decision_1.0', value: {} },
      ],
    } as unknown as SupportDecision,
  ]);
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  expect(document.querySelector('[data-cy="decision-premises-to-send"]')).toBeNull();
  await expect(saveTheTab()).resolves.toBe(true);

  expect(sentJson().value).toMatchObject({
    premises: {
      name: 'Testkrogen',
      address: {
        street: mockEnv.mockCompanyAddress.street,
        postalCode: mockEnv.mockCompanyAddress.postalCode,
        city: mockEnv.mockCompanyAddress.city,
      },
    },
  });
});

test('an action errand whose premises are already written has nothing left to save', async () => {
  const address = {
    street: mockEnv.mockCompanyAddress.street,
    postalCode: mockEnv.mockCompanyAddress.postalCode,
    city: mockEnv.mockCompanyAddress.city,
  };
  vi.mocked(getSupportActionErrandOrigin).mockResolvedValue({ premisesAddress: address });
  vi.mocked(getSupportDecisions).mockResolvedValue([
    {
      id: 'decision-id',
      status: 'DRAFT',
      outcome: 'WARNING',
      version: 1,
      jsonParameters: [
        {
          key: 'aot_action_errand_decision',
          schemaId: '2281_aot_action_errand_decision_1.0',
          value: { premises: { address } },
        },
      ],
    } as unknown as SupportDecision,
  ]);
  useSupportStore.setState({ supportErrand: actionErrand() });
  await renderTab();

  expect(unsavedHint()).toBeNull();
});

test('an outcome taken from the investigation is reported as unsaved, so the step asks for a save and not an outcome', async () => {
  // The process step reads the decisions the service has. An outcome standing in the form alone would make it
  // say that none was chosen, although one is shown, so the tab has to report that there is something to save.
  everyOutcomeIsRegistered();
  vi.mocked(getSupportInvestigation).mockResolvedValue({ recommendation: 'WARNING' } as never);
  useSupportStore.setState({ supportErrand: actionErrand() });

  const setUnsaved = await renderTab();

  await waitFor(() => expect(select('outcome').value).toBe('WARNING'));
  expect(setUnsaved).toHaveBeenLastCalledWith(true);
  expect(awaitsOutcomeHint()).toBeNull();

  await expect(saveTheTab()).resolves.toBe(true);
  expect(createSupportDecision).toHaveBeenCalled();
});

const INSPECTION_LABELS = [
  { classification: 'CATEGORY', resourceName: 'INSPECTION' },
  { classification: 'TYPE', resourceName: 'INTERNAL_INSPECTION', displayName: 'Inre tillsyn' },
];

const inspectionErrand = (): SupportErrand =>
  ({
    ...errand,
    labels: INSPECTION_LABELS,
    process: { processKey: 'internal-inspection', currentActivityId: 'decision_phase' },
  } as unknown as SupportErrand);

const theTwoInspectionOutcomesAreRegistered = () =>
  useMetadataStore.setState({
    supportMetadata: {
      namespace: 'AOT',
      decisionOutcomes: [
        { name: 'INSPECTION_CLOSED', displayName: 'Tillsynen avslutas utan vidare åtgärd' },
        { name: 'INSPECTION_CLOSED_WITH_DEFICIENCIES', displayName: 'Tillsynen avslutas med brister' },
      ],
    } as SupportMetadata,
  });

const renderInspectionTab = async () => {
  theTwoInspectionOutcomesAreRegistered();
  useSupportStore.setState({ supportErrand: inspectionErrand() });
  render(<SupportErrandDecisionTab setUnsaved={vi.fn()} setHasContent={vi.fn()} writable />);
  await waitFor(() => expect(select('outcome')).toBeTruthy());
};

test('a tillsyn is closed with one of two outcomes, and is asked for nothing a permit needs', async () => {
  await renderInspectionTab();

  expect(offeredOutcomes()).toEqual(['INSPECTION_CLOSED', 'INSPECTION_CLOSED_WITH_DEFICIENCIES']);
  expect(input('clauses')).toBeNull();
  expect(input('justification')).toBeNull();
  expect(input('valid-from')).toBeNull();
  expect(input('delegation')).toBeNull();
  expect(select('role')).toBeNull();
  expect(document.querySelector('[data-cy="decision-basis"]')).toBeNull();
});

test('what a tillsyn says about an action errand follows the outcome the handler picks', async () => {
  await renderInspectionTab();

  expect(document.body.textContent).toContain('common:decision.inspection.outcome_decides');

  fireEvent.change(select('outcome'), { target: { value: 'INSPECTION_CLOSED_WITH_DEFICIENCIES' } });
  expect(document.body.textContent).toContain('common:decision.inspection.action_errand');

  fireEvent.change(select('outcome'), { target: { value: 'INSPECTION_CLOSED' } });
  expect(document.body.textContent).toContain('common:decision.inspection.no_action_errand');
});

test('a tillsyn is saved by its outcome alone, with no permit JSON for a schema that would refuse it', async () => {
  useSupportStore.setState({ activeTabKey: 'decision' });
  await renderInspectionTab();

  fireEvent.change(select('outcome'), { target: { value: 'INSPECTION_CLOSED_WITH_DEFICIENCIES' } });

  await expect(saveTheTab()).resolves.toBe(true);

  expect(vi.mocked(createSupportDecision).mock.calls[0][2]).toMatchObject({
    outcome: 'INSPECTION_CLOSED_WITH_DEFICIENCIES',
  });
  expect(saveSupportDecisionJsonParameter).not.toHaveBeenCalled();
});
