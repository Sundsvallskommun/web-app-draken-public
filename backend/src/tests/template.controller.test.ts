import { HttpException } from '@exceptions/HttpException';

import { TemplateController } from '@/controllers/template.controller';

import { mockReq } from './helpers/http';
import { mockHandledMunicipalityId, mockMunicipalityId } from './helpers/mock-data';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const selector = {
  identifier: 'referral-enforcement-authority',
  content: '',
  parameters: { caseNumber: 'AOT-26100008' },
};

const makeController = (given?: TemplateController) => {
  const controller = given ?? new TemplateController();
  const api = {
    post: vi.fn(async (_config: { url?: string; data?: unknown; propagateClientError?: boolean }) => ({
      data: { output: 'JVBERi0xLg==' },
      message: 'success',
    })),
  };
  Object.assign(controller as object, { apiService: api });
  return { controller, api };
};

describe('rendering a template as pdf', () => {
  it('asks the templating service for the pdf of a stored template', async () => {
    const { controller, api } = makeController();

    const answer = await controller.decisionPreviewPdf(mockReq(), selector);

    expect(answer.data.output).toBe('JVBERi0xLg==');
    expect(api.post.mock.calls[0][0]).toMatchObject({
      url: expect.stringContaining(`${mockMunicipalityId}/render/pdf`),
      data: selector,
    });
  });

  it('asks for the watermarked pdf when the handler is only looking', async () => {
    const { controller, api } = makeController();

    const answer = await controller.previewPdfWithWatermark(mockReq(), selector);

    expect(answer.data.output).toBe('JVBERi0xLg==');
    expect(api.post.mock.calls[0][0]).toMatchObject({
      url: expect.stringContaining(`${mockMunicipalityId}/render/pdf/preview`),
      data: selector,
    });
  });

  it('keeps the two apart, so a document meant to be sent carries no watermark', async () => {
    const { controller, api } = makeController();

    await controller.decisionPreviewPdf(mockReq(), selector);

    expect(api.post.mock.calls[0][0].url).not.toContain('/preview');
  });

  it('lets the templating service say what it objects to, so the handler is not left with an opaque failure', async () => {
    const { controller, api } = makeController();

    await controller.previewPdfWithWatermark(mockReq(), selector);

    expect(api.post.mock.calls[0][0].propagateClientError).toBe(true);
  });
});

describe('rendering the copy of another municipality', () => {
  const inHandledMunicipality = { ...selector, municipalityId: mockHandledMunicipalityId };

  it('renders in the municipality the caller asks for', async () => {
    const { controller, api } = makeController();

    await controller.previewPdfWithWatermark(mockReq(), inHandledMunicipality);

    expect(api.post.mock.calls[0][0].url).toContain(`${mockHandledMunicipalityId}/render/pdf/preview`);
  });

  it("keeps the municipality out of the body, which is the templating service's own request", async () => {
    const { controller, api } = makeController();

    await controller.previewPdfWithWatermark(mockReq(), inHandledMunicipality);

    expect(api.post.mock.calls[0][0].data).toEqual(selector);
  });

  it('refuses a municipality the unit does not handle, so the caller cannot pick any municipality at all', async () => {
    const { controller, api } = makeController();

    await expect(controller.previewPdfWithWatermark(mockReq(), { ...selector, municipalityId: '1984' })).rejects.toMatchObject({
      status: 400,
    });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('renders in its own municipality when the one asked for keeps no copy of the template', async () => {
    const { controller, api } = makeController();
    api.post.mockRejectedValueOnce(new HttpException(404, 'Not found'));

    const answer = await controller.previewPdfWithWatermark(mockReq(), inHandledMunicipality);

    expect(answer.data.output).toBe('JVBERi0xLg==');
    expect(api.post.mock.calls[1][0].url).toContain(`${mockMunicipalityId}/render/pdf/preview`);
  });

  it('lets a failure that is not a missing copy through, so a parameter the template objects to is still reported', async () => {
    const { controller, api } = makeController();
    api.post.mockRejectedValueOnce(new HttpException(400, 'Missing parameter'));

    await expect(controller.previewPdfWithWatermark(mockReq(), inHandledMunicipality)).rejects.toMatchObject({ status: 400 });
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('handles Timrå in the AoT drake even when no variable names it, so a deployment that says nothing still renders its copies', async () => {
    vi.stubEnv('APPLICATION', 'AOT');
    vi.stubEnv('HANDLED_MUNICIPALITY_IDS', '');
    vi.resetModules();
    const { TemplateController: freshController } = await import('@/controllers/template.controller');
    const { controller, api } = makeController(new freshController());

    await controller.previewPdfWithWatermark(mockReq(), { ...selector, municipalityId: '2262' });

    expect(api.post.mock.calls[0][0].url).toContain('2262/render/pdf/preview');
  });

  it('handles no other municipality in a drake whose variable names none, so every other drake answers as before', async () => {
    vi.stubEnv('APPLICATION', 'KC');
    vi.stubEnv('HANDLED_MUNICIPALITY_IDS', '');
    vi.resetModules();
    const { TemplateController: freshController } = await import('@/controllers/template.controller');
    const { controller, api } = makeController(new freshController());

    await expect(controller.previewPdfWithWatermark(mockReq(), { ...selector, municipalityId: mockHandledMunicipalityId })).rejects.toMatchObject({
      status: 400,
    });
    expect(api.post).not.toHaveBeenCalled();
  });

  it("asks only once when the caller asks for the application's own municipality", async () => {
    const { controller, api } = makeController();

    await controller.previewPdfWithWatermark(mockReq(), { ...selector, municipalityId: mockMunicipalityId });

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][0].url).toContain(`${mockMunicipalityId}/render/pdf/preview`);
  });
});
