import { Page } from '@playwright/test';

import { mockAdmins } from '../case-data/fixtures/mockAdmins';
import { mockMe } from '../case-data/fixtures/mockMe';
import { BaseFixtures, expect, test } from '../fixtures/base.fixture';
import { mockConversationMessages, mockConversations } from '../lop/fixtures/mockConversations';
import { mockRelations } from '../lop/fixtures/mockRelations';
import { mockComments } from './fixtures/mockComments';
import {
  mockHandoverPreview,
  mockHandoverResult,
  mockLabelTargetBestEffortPreview,
  mockLabelTarget,
  mockLabelTargetMetadata,
  mockLabelTargetPreview,
  mockNamespaceConfigs,
} from './fixtures/mockHandover';
import { mockMetaData } from './fixtures/mockMetadata';
import { mockStakeholderStatus } from './fixtures/mockStakeholderStatus';
import { mockSupportAdminsResponse } from './fixtures/mockSupportAdmins';
import { mockSupportAttachments, mockSupportErrand, mockSupportMessages } from './fixtures/mockSupportErrands';
import { mockSupportHistory } from './fixtures/mockSupportHistory';
import { mockSubscriptions } from './fixtures/mockSupportSubscriptions';
import { MODAL_DIALOG } from '../utils/modal';

test.describe('errand handover to another namespace', () => {
  test.beforeEach(async ({ page, mockRoute }) => {
    await page.context().addCookies([{ name: 'connect.sid', value: 'test-session', domain: 'localhost', path: '/' }]);
    await mockRoute('**/administrators', mockAdmins, { method: 'GET' });
    await mockRoute('**/users/admins', mockSupportAdminsResponse, { method: 'GET' });
    await mockRoute('**/me', mockMe, { method: 'GET' });
    await mockRoute('**/featureflags', [], { method: 'GET' });
    await mockRoute('**/supportsubscriptions/2281', mockSubscriptions, { method: 'GET' });
    await mockRoute('**/supportattachments/2281/errands/*/attachments', mockSupportAttachments, { method: 'GET' });
    await mockRoute(`**/supportmessage/2281/errands/${mockSupportErrand.id}/communication`, mockSupportMessages, {
      method: 'GET',
    });
    await mockRoute(`**/supportnotes/2281/${mockSupportErrand.id}`, mockComments, { method: 'GET' });
    await mockRoute(`**/supporthistory/2281/${mockSupportErrand.id}`, mockSupportHistory, { method: 'GET' });
    await mockRoute('**/supportmetadata/2281', mockMetaData, { method: 'GET' });
    await mockRoute('**/sourcerelations/**/**', mockRelations, { method: 'GET' });
    await mockRoute('**/targetrelations/**/**', mockRelations, { method: 'GET' });
    await mockRoute('**/communication/conversations/count-read-by*', [], { method: 'GET' });
    await mockRoute('**/namespace/errands/**/communication/conversations', mockConversations, { method: 'GET' });
    await mockRoute('**/errands/**/communication/conversations/*/messages', mockConversationMessages, {
      method: 'GET',
    });
    await mockRoute('**/party/*/statuses', mockStakeholderStatus, { method: 'GET' });
    await mockRoute(`**/supporterrands/errandnumber/${mockSupportErrand.errandNumber}`, mockSupportErrand, {
      method: 'GET',
    });
    // Refetch of the (now closed) source errand after a successful handover, mirroring MEX.
    await mockRoute(
      `**/supporterrands/2281/${mockSupportErrand.id}`,
      { ...mockSupportErrand, status: 'SOLVED', resolution: 'PREPARED' },
      { method: 'GET' }
    );
    // The client closes the source errand after the handover.
    await mockRoute(`**/supporterrands/2281/${mockSupportErrand.id}`, mockSupportErrand, { method: 'PATCH' });

    // Handover-specific endpoints
    await mockRoute('**/supportnamespaceconfigs/2281', mockNamespaceConfigs, { method: 'GET' });
    await mockRoute('**/supportnamespacemetadata/2281/*', {}, { method: 'GET' });
    await mockRoute(`**/supporterrands/2281/${mockSupportErrand.id}/handover/preview`, mockHandoverPreview, {
      method: 'POST',
    });
    await mockRoute(`**/supporterrands/2281/${mockSupportErrand.id}/handover`, mockHandoverResult, {
      method: 'POST',
      status: 201,
    });
  });

  test('hands over the errand to another namespace and closes the modal', async ({ page, dismissCookieConsent }) => {
    // Dismissing the post-handover close modal closes the tab; keep the page alive for the rest of the test.
    await page.addInitScript(() => {
      window.close = () => undefined;
    });
    await page.goto('arende/KC-00000001');
    await page.waitForResponse((resp) => resp.url().includes('supporterrands') && resp.status() === 200);
    await dismissCookieConsent();

    // Step 1 – open modal, choose "Draken" and pick the target namespace (where MEX is also listed).
    await page.locator('[data-cy="forward-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await expect(page.locator(MODAL_DIALOG)).toBeVisible();
    await page.locator(`${MODAL_DIALOG} [type="radio"]`).nth(0).check();

    // Selecting the namespace triggers the preview automatically (no "Nästa" click).
    const previewResponse = page.waitForResponse((resp) => resp.url().includes('/handover/preview'));
    await page.locator(`${MODAL_DIALOG} [data-cy="resolution-input"]`).selectOption('ROB');
    await previewResponse;

    // Step 2 – review renders, auto-suggestions are preselected.
    await expect(page.locator('[data-cy="handover-review"]')).toBeVisible();
    await expect(page.locator('[data-cy="handover-category-select"]')).toHaveValue('ADMINISTRATION');
    await expect(page.locator('[data-cy="handover-type-select"]')).toHaveValue('GENERAL');
    await expect(page.locator('[data-cy="handover-contactreason-select"]')).toHaveValue('Allmän fråga');
    await expect(page.locator('[data-cy="handover-warning"]')).toContainText(
      'Rollen "ADMINISTRATOR" finns inte hos den mottagande draken och kommer inte att kopieras.'
    );

    // The required fields are marked, as the label fields of a label target are.
    const review = page.locator('[data-cy="handover-review"]');
    await expect(review.getByText('Kategori*', { exact: true })).toBeVisible();
    await expect(review.getByText('Ärendetyp*', { exact: true })).toBeVisible();
    await expect(review.getByText('Kontaktorsak*', { exact: true })).toBeVisible();

    // A two-level target's own choice overrides the suggested type.
    await page.locator('[data-cy="handover-type-select"]').selectOption('OTHER');

    // Step 2 -> execute. Same label + confirmation dialog as the MEX forward.
    await page.locator('[data-cy="handover-submit-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await expect(page.locator('.sk-dialog')).toContainText('Vill du överlämna ärendet?');

    // Assert the idempotency key is sent so retries don't create duplicates.
    const handoverRequest = page.waitForRequest((req) => req.url().endsWith('/handover') && req.method() === 'POST');
    const closeRequest = page.waitForRequest(
      (req) => req.url().endsWith(`/supporterrands/2281/${mockSupportErrand.id}`) && req.method() === 'PATCH'
    );
    await page.locator('.sk-dialog .sk-btn-primary').filter({ hasText: 'Ja' }).click();
    const request = await handoverRequest;
    expect(request.headers()['idempotency-key']).toBeTruthy();
    expect(request.postDataJSON().mapping.classification).toEqual({ category: 'ADMINISTRATION', type: 'OTHER' });

    // After the handover the client closes the source errand with Förberett; the close modal then opens to
    // confirm or change the code.
    expect((await closeRequest).postDataJSON()).toEqual({ status: 'SOLVED', resolution: 'PREPARED' });
    const closeModal = page.locator(MODAL_DIALOG).filter({ hasText: 'Avsluta ärendet' });
    await expect(closeModal).toBeVisible();
    await expect(closeModal.locator('[data-cy="current-resolution"]')).toHaveText('Förberett');
    await expect(closeModal.getByRole('button', { name: 'Ändra lösningskod' })).toBeVisible();
    await closeModal.getByRole('button', { name: 'Klart' }).click();
    await expect(closeModal).toBeHidden();
  });

  test('names the fields the errand lacks instead of showing them empty', async ({
    page,
    mockRoute,
    dismissCookieConsent,
  }) => {
    await mockRoute(
      `**/supporterrands/errandnumber/${mockSupportErrand.errandNumber}`,
      { ...mockSupportErrand, description: '<p><br></p>', stakeholders: [] },
      { method: 'GET' }
    );

    await page.goto('arende/KC-00000001');
    await page.waitForResponse((resp) => resp.url().includes('supporterrands') && resp.status() === 200);
    await dismissCookieConsent();

    await page.locator('[data-cy="forward-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await expect(page.locator(MODAL_DIALOG)).toBeVisible();
    await page.locator(`${MODAL_DIALOG} [type="radio"]`).nth(0).check();

    const summary = page.locator('[data-cy="handover-autocopy"]');
    const missingFields = summary.locator('[data-cy="forward-missing-fields"]');
    await expect(missingFields).toContainText('Uppgifter som saknas');
    await expect(missingFields).toContainText(
      'Ärendebeskrivning och parter saknas i detta ärende och kommer därför inte att överlämnas.'
    );
    await expect(summary.getByText('Ärendebeskrivning', { exact: true })).toHaveCount(0);
    await expect(summary.getByText('Parter', { exact: true })).toHaveCount(0);
    await expect(summary.getByText('Ärendenummer', { exact: true })).toBeVisible();
  });

  test('shows no missing-fields note when the errand has every field', async ({ page, dismissCookieConsent }) => {
    await page.goto('arende/KC-00000001');
    await page.waitForResponse((resp) => resp.url().includes('supporterrands') && resp.status() === 200);
    await dismissCookieConsent();

    await page.locator('[data-cy="forward-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await page.locator(`${MODAL_DIALOG} [type="radio"]`).nth(0).check();

    const summary = page.locator('[data-cy="handover-autocopy"]');
    await expect(summary.getByText('Parter', { exact: true })).toBeVisible();
    await expect(summary.locator('[data-cy="forward-missing-fields"]')).toHaveCount(0);
  });

  /** Hands the KC errand over to the label target, given the preview it gets; returns the sent mapping. */
  const handOverToLabelTarget = async (
    {
      page,
      mockRoute,
      dismissCookieConsent,
    }: { page: Page } & Pick<BaseFixtures, 'mockRoute' | 'dismissCookieConsent'>,
    preview: unknown
  ) => {
    await mockRoute('**/supportnamespaceconfigs/2281', [...mockNamespaceConfigs, mockLabelTarget], { method: 'GET' });
    await mockRoute('**/supportnamespacemetadata/2281/*', mockLabelTargetMetadata, { method: 'GET' });
    await mockRoute(`**/supporterrands/2281/${mockSupportErrand.id}/handover/preview`, preview, { method: 'POST' });

    await page.goto('arende/KC-00000001');
    await page.waitForResponse((resp) => resp.url().includes('supporterrands') && resp.status() === 200);
    await dismissCookieConsent();

    await page.locator('[data-cy="forward-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await expect(page.locator(MODAL_DIALOG)).toBeVisible();
    await page.locator(`${MODAL_DIALOG} [type="radio"]`).nth(0).check();

    const previewResponse = page.waitForResponse((resp) => resp.url().includes('/handover/preview'));
    await page.locator(`${MODAL_DIALOG} [data-cy="resolution-input"]`).selectOption(mockLabelTarget.namespace);
    await previewResponse;

    // The deepest suggested label and its ancestors are preselected and marked as an auto-suggestion.
    const labels = page.locator('[data-cy="handover-labels"]');
    await expect(labels.locator('[data-cy="labelCategory-input"][placeholder="Lön"]')).toBeVisible();
    await expect(labels.locator('[data-cy="labelType-input"][placeholder="Lönespecifikation"]')).toBeVisible();
    await expect(labels.locator('[data-cy="handover-auto-suggest"]')).toBeVisible();

    await page.locator('[data-cy="handover-submit-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    const handoverRequest = page.waitForRequest((req) => req.url().endsWith('/handover') && req.method() === 'POST');
    await page.locator('.sk-dialog .sk-btn-primary').filter({ hasText: 'Ja' }).click();
    return (await handoverRequest).postDataJSON().mapping;
  };

  test('sends the suggested labels and classification for a label target', async ({
    page,
    mockRoute,
    dismissCookieConsent,
  }) => {
    const mapping = await handOverToLabelTarget({ page, mockRoute, dismissCookieConsent }, mockLabelTargetPreview);

    expect(mapping.labels).toEqual(['label-salary', 'label-payslip']);
    expect(mapping.classification).toEqual({ category: 'ADMINISTRATION', type: 'GENERAL' });
  });

  test('leaves the classification out for a label target the preview suggests none for', async ({
    page,
    mockRoute,
    dismissCookieConsent,
  }) => {
    const { mappingRequired } = mockLabelTargetPreview;
    const preview = {
      ...mockLabelTargetPreview,
      mappingRequired: {
        ...mappingRequired,
        classification: { ...mappingRequired.classification, suggestedCategory: null, suggestedType: null },
      },
    };

    const mapping = await handOverToLabelTarget({ page, mockRoute, dismissCookieConsent }, preview);

    expect(mapping).not.toHaveProperty('classification');
  });
  /** Opens the handover to the label target with the BEST_EFFORT preview, up to step 2. */
  const openBestEffortHandover = async ({
    page,
    mockRoute,
    dismissCookieConsent,
  }: { page: Page } & Pick<BaseFixtures, 'mockRoute' | 'dismissCookieConsent'>) => {
    await mockRoute('**/supportnamespaceconfigs/2281', [...mockNamespaceConfigs, mockLabelTarget], { method: 'GET' });
    await mockRoute('**/supportnamespacemetadata/2281/*', mockLabelTargetMetadata, { method: 'GET' });
    await mockRoute(
      `**/supporterrands/2281/${mockSupportErrand.id}/handover/preview`,
      mockLabelTargetBestEffortPreview,
      { method: 'POST' }
    );

    await page.goto('arende/KC-00000001');
    await page.waitForResponse((resp) => resp.url().includes('supporterrands') && resp.status() === 200);
    await dismissCookieConsent();

    await page.locator('[data-cy="forward-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await expect(page.locator(MODAL_DIALOG)).toBeVisible();
    await page.locator(`${MODAL_DIALOG} [type="radio"]`).nth(0).check();
    const previewResponse = page.waitForResponse((resp) => resp.url().includes('/handover/preview'));
    await page.locator(`${MODAL_DIALOG} [data-cy="resolution-input"]`).selectOption(mockLabelTarget.namespace);
    await previewResponse;
    await expect(page.locator('[data-cy="handover-review"]')).toBeVisible();
  };

  test('requires a choice when the categorization has no exact match', async ({
    page,
    mockRoute,
    dismissCookieConsent,
  }) => {
    await openBestEffortHandover({ page, mockRoute, dismissCookieConsent });

    // Warned, the nearest candidates by their full path, nothing preselected and the handover locked.
    await expect(page.locator('[data-cy="handover-best-effort-warning"]')).toContainText(
      'Kategoriseringen kunde inte matchas entydigt hos mottagaren'
    );
    const select = page.locator('[data-cy="handover-best-effort-select"]');
    await expect(select).toHaveValue('');
    await expect(select.locator('option')).toHaveText(['Välj alternativ', 'Pension › Allmänt', 'Lön › Övrigt']);
    await expect(page.locator('[data-cy="handover-labels"] [data-cy="handover-auto-suggest"]')).toHaveCount(0);
    const submit = page.locator('[data-cy="handover-submit-button"]').filter({ hasText: 'Överlämna ärendet' });
    await expect(submit).toBeDisabled();

    // Choosing a candidate fills in the picker and unlocks the handover.
    await select.selectOption('label-pension-general');
    const labels = page.locator('[data-cy="handover-labels"]');
    await expect(labels.locator('[data-cy="labelCategory-input"][placeholder="Pension"]')).toBeVisible();
    await expect(labels.locator('[data-cy="labelType-input"][placeholder="Allmänt"]')).toBeVisible();
    await expect(submit).toBeEnabled();

    await submit.click();
    const handoverRequest = page.waitForRequest((req) => req.url().endsWith('/handover') && req.method() === 'POST');
    await page.locator('.sk-dialog .sk-btn-primary').filter({ hasText: 'Ja' }).click();
    expect((await handoverRequest).postDataJSON().mapping.labels).toEqual(['label-pension', 'label-pension-general']);
  });

  test('marks the categorization when execute rejects the handover for a missing choice', async ({
    page,
    mockRoute,
    dismissCookieConsent,
  }) => {
    await mockRoute(
      `**/supporterrands/2281/${mockSupportErrand.id}/handover`,
      { message: 'Bad Request' },
      { method: 'POST', status: 400 }
    );
    await openBestEffortHandover({ page, mockRoute, dismissCookieConsent });

    await page.locator('[data-cy="handover-best-effort-select"]').selectOption('label-salary-other');
    await page.locator('[data-cy="handover-submit-button"]').filter({ hasText: 'Överlämna ärendet' }).click();
    await page.locator('.sk-dialog .sk-btn-primary').filter({ hasText: 'Ja' }).click();

    await expect(page.locator('[data-cy="handover-error"]')).toBeVisible();
    await expect(page.locator('[data-cy="handover-best-effort-error"]')).toContainText(
      'Mottagaren kräver ett val av kategori och ärendetyp'
    );

    // A new choice clears the mark.
    await page.locator('[data-cy="handover-best-effort-select"]').selectOption('label-pension-general');
    await expect(page.locator('[data-cy="handover-best-effort-error"]')).toHaveCount(0);
  });
});
