// @vitest-environment jsdom
import { renderTemplatePdf, renderTemplatePdfPreview } from '@common/services/template-render-service';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { TemplatePdfPreview } from './template-pdf-preview.component';

vi.mock('@common/services/template-render-service', () => ({
  renderTemplatePdf: vi.fn(),
  renderTemplatePdfPreview: vi.fn(),
}));

const PARAMETERS = { caseNumber: 'AOT-26100008' };

beforeEach(() => {
  vi.mocked(renderTemplatePdf).mockReset().mockResolvedValue('cGRm');
  vi.mocked(renderTemplatePdfPreview).mockReset().mockResolvedValue('cGRm');
});

afterEach(cleanup);

test('renders the copy of the municipality it is given, which is the one the errand belongs to', async () => {
  render(
    <TemplatePdfPreview
      watermarked
      debounceMs={0}
      identifier="serving-permit-certificate"
      parameters={PARAMETERS}
      municipalityId="2262"
    />
  );

  await waitFor(() =>
    expect(renderTemplatePdfPreview).toHaveBeenCalledWith('serving-permit-certificate', PARAMETERS, '2262')
  );
});

test('asks for no municipality when it is given none, so the drakens own renders as before', async () => {
  render(<TemplatePdfPreview debounceMs={0} identifier="action-errand-decision" parameters={PARAMETERS} />);

  await waitFor(() => expect(renderTemplatePdf).toHaveBeenCalledWith('action-errand-decision', PARAMETERS, undefined));
});

test('renders again when the errand hands it another municipality', async () => {
  const { rerender } = render(
    <TemplatePdfPreview
      debounceMs={0}
      identifier="serving-permit-certificate"
      parameters={PARAMETERS}
      municipalityId="2281"
    />
  );
  await waitFor(() => expect(renderTemplatePdf).toHaveBeenCalledTimes(1));

  rerender(
    <TemplatePdfPreview
      debounceMs={0}
      identifier="serving-permit-certificate"
      parameters={PARAMETERS}
      municipalityId="2262"
    />
  );

  await waitFor(() => expect(vi.mocked(renderTemplatePdf).mock.calls[1][2]).toBe('2262'));
});
