import { HttpException } from '@exceptions/HttpException';
import { RequestWithUser } from '@interfaces/auth.interface';
import authMiddleware from '@middlewares/auth.middleware';
import { validationMiddleware } from '@middlewares/validation.middleware';
import ApiService from '@services/api.service';
import { isAOT } from '@services/application.service';
import { logger } from '@utils/logger';
import { IsObject, IsOptional, IsString } from 'class-validator';
import { Body, Controller, Get, HttpCode, Param, Post, QueryParam, Req, UseBefore } from 'routing-controllers';
import { OpenAPI } from 'routing-controllers-openapi';

import { CASEDATA_NAMESPACE, HANDLED_MUNICIPALITY_IDS, MUNICIPALITY_ID, SUPPORTMANAGEMENT_NAMESPACE } from '@/config';
import { apiServiceName } from '@/config/api-config';
import { DetailedTemplateResponse } from '@/data-contracts/templating/data-contracts';

interface ResponseData {
  data: any;
  message: string;
}

const compareTemplateVersion = (a?: string, b?: string): number => {
  if (a && b) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  }
  if (a && !b) return 1;
  if (!a && b) return -1;
  return 0;
};

const isCandidateNewer = (candidate: DetailedTemplateResponse, current: DetailedTemplateResponse): boolean => {
  const versionCompare = compareTemplateVersion(candidate.version, current.version);
  if (versionCompare !== 0) {
    return versionCompare > 0;
  }
  const candidateModified = candidate.lastModifiedAt ? new Date(candidate.lastModifiedAt).getTime() : 0;
  const currentModified = current.lastModifiedAt ? new Date(current.lastModifiedAt).getTime() : 0;
  return candidateModified > currentModified;
};

class TemplateSelector {
  @IsString()
  @IsOptional()
  identifier!: string;
  @IsString()
  @IsOptional()
  content!: string;
  @IsObject()
  @IsOptional()
  parameters!: { [key: string]: string } | { [key: string]: object };
  /**
   * Which municipality's copy of the template to render. Left out, the render goes to this application's own
   * municipality, which is how every other application calls these routes. The three routes that render a
   * stored template read it; the ones that render a template the caller passes in have no copy to choose and
   * drop it.
   */
  @IsString()
  @IsOptional()
  municipalityId?: string;
}

/** The two municipalities the alcohol and tobacco unit handles the permits of, which its errands belong to. */
const AOT_MUNICIPALITY_IDS = ['2281', '2262'];

const municipalitiesFromEnv = (HANDLED_MUNICIPALITY_IDS ?? '')
  .split(',')
  .map(municipalityId => municipalityId.trim())
  .filter(Boolean);

/**
 * AoT handles two municipalities whatever its deployment says, so a missing variable is not allowed to refuse
 * the render of a Timrå errand's document, which rendered before this field existed. Every other application
 * handles none until its env names them, and so answers exactly as it did before.
 */
const defaultHandledMunicipalities = (): string[] => (isAOT() ? AOT_MUNICIPALITY_IDS : []);

const HANDLED_MUNICIPALITIES = municipalitiesFromEnv.length > 0 ? municipalitiesFromEnv : defaultHandledMunicipalities();

const isHandledMunicipality = (municipalityId: string): boolean =>
  municipalityId === MUNICIPALITY_ID || HANDLED_MUNICIPALITIES.includes(municipalityId);

/**
 * The municipality a render goes to. A municipality the unit does not handle is refused rather than passed on,
 * since the municipality in the url is what picks the copy of the template, and the caller chooses it.
 */
const renderMunicipality = (requested: string | undefined): string => {
  if (!requested) return MUNICIPALITY_ID!;
  if (!isHandledMunicipality(requested)) {
    throw new HttpException(400, `Municipality ${requested} is not handled by this application`);
  }
  return requested;
};

/** The municipality travels in the body of the request to this application, and no further. */
const templateRequest = (selector: TemplateSelector): TemplateSelector =>
  ({
    identifier: selector.identifier,
    content: selector.content,
    parameters: selector.parameters,
  }) as TemplateSelector;

const TEMPLATE_NOT_FOUND = 404;

const keepsNoCopy = (failure: unknown): boolean => (failure as HttpException)?.status === TEMPLATE_NOT_FOUND;

interface PdfRender {
  output: string;
}

interface Template {
  identifier: string;
  name: string;
  description: string;
  metadata: [
    {
      key: string;
      value: string;
    },
  ];
  defaultValues: [
    {
      fieldName: string;
      value: string;
    },
  ];
  content: string;
}

@Controller()
export class TemplateController {
  private apiService = new ApiService();
  SERVICE = apiServiceName('templating');

  private async renderedIn(municipalityId: string, route: string, data: TemplateSelector, req: RequestWithUser): Promise<PdfRender> {
    const url = `${this.SERVICE}/${municipalityId}/${route}`;
    const response = await this.apiService.post<PdfRender, TemplateSelector>({ url, data, propagateClientError: true }, req.user);
    return response.data;
  }

  /**
   * The render, from the municipality the caller asks for. A municipality that keeps no copy of the template
   * answers 404, and this application's own municipality renders it instead, since that is where every
   * template stands.
   */
  private async rendered(route: string, selector: TemplateSelector, req: RequestWithUser): Promise<PdfRender> {
    const municipalityId = renderMunicipality(selector.municipalityId);
    const data = templateRequest(selector);
    if (municipalityId === MUNICIPALITY_ID) {
      return this.renderedIn(municipalityId, route, data, req);
    }
    return this.renderedIn(municipalityId, route, data, req).catch(failure => {
      if (!keepsNoCopy(failure)) throw failure;
      logger.warn(`Template '${selector.identifier}' has no copy in ${municipalityId}, rendering it in ${MUNICIPALITY_ID}`);
      return this.renderedIn(MUNICIPALITY_ID!, route, data, req);
    });
  }

  @Post('/templates/phrases')
  @OpenAPI({ summary: 'Fetch phrases for decision' })
  @UseBefore(authMiddleware)
  async templatePhrases(@Req() req: RequestWithUser, @Body() templateSelector: TemplateSelector): Promise<ResponseData> {
    const url = `${this.SERVICE}/${MUNICIPALITY_ID}/render`;
    const res = await this.apiService.post<PdfRender, TemplateSelector>(
      { url, data: templateRequest(templateSelector), propagateClientError: true },
      req.user,
    );
    return { data: { content: res.data.output }, message: 'success' } as ResponseData;
  }

  @Get('/templates/decision/driver/approval')
  @OpenAPI({ summary: 'Fetch template for type: decision.approved' })
  @UseBefore(authMiddleware)
  async templateDecisionDriverApproval(@Req() req: RequestWithUser): Promise<ResponseData> {
    const templateIdentifier = 'sbk.rph.decision.driver.approval';
    const url = `${this.SERVICE}/${MUNICIPALITY_ID}/templates/${templateIdentifier}`;
    const res = await this.apiService.get<Template>({ url }, req.user);
    return { data: res.data, message: 'success' } as ResponseData;
  }

  @Post('/render')
  @HttpCode(201)
  @OpenAPI({ summary: 'Render html preview of decision from stored template' })
  @UseBefore(authMiddleware, validationMiddleware(TemplateSelector, 'body'))
  async decisionPreviewHtml(@Req() req: RequestWithUser, @Body() templateSelector: TemplateSelector): Promise<{ data: PdfRender; message: string }> {
    return { data: await this.rendered('render', templateSelector, req), message: `Decision HTML rendered` };
  }

  @Post('/render/pdf')
  @HttpCode(201)
  @OpenAPI({ summary: 'Render pdf preview of decision from stored template' })
  @UseBefore(authMiddleware, validationMiddleware(TemplateSelector, 'body'))
  async decisionPreviewPdf(@Req() req: RequestWithUser, @Body() templateSelector: TemplateSelector): Promise<{ data: PdfRender; message: string }> {
    return { data: await this.rendered('render/pdf', templateSelector, req), message: `Decision PDF rendered` };
  }

  @Post('/render/pdf/preview')
  @HttpCode(201)
  @OpenAPI({ summary: 'Render a watermarked pdf preview from stored template' })
  @UseBefore(authMiddleware, validationMiddleware(TemplateSelector, 'body'))
  async previewPdfWithWatermark(
    @Req() req: RequestWithUser,
    @Body() templateSelector: TemplateSelector,
  ): Promise<{ data: PdfRender; message: string }> {
    return { data: await this.rendered('render/pdf/preview', templateSelector, req), message: 'Watermarked PDF rendered' };
  }

  @Post('/render/direct/pdf')
  @HttpCode(201)
  @OpenAPI({ summary: 'Render pdf preview of decision from passed in template string' })
  @UseBefore(authMiddleware, validationMiddleware(TemplateSelector, 'body'))
  async decisionPreviewDirectPdf(
    @Req() req: RequestWithUser,
    @Body() templateSelector: TemplateSelector,
  ): Promise<{ data: PdfRender; message: string }> {
    const url = `${this.SERVICE}/${MUNICIPALITY_ID}/render/direct/pdf`;
    const response = await this.apiService.post<PdfRender, TemplateSelector>(
      { url, data: templateRequest(templateSelector), propagateClientError: true },
      req.user,
    );
    return { data: response.data, message: `Decision PDF rendered` };
  }

  @Get('/templates')
  @OpenAPI({ summary: 'Fetch templates by identifier prefix' })
  @UseBefore(authMiddleware)
  async getMessageTemplates(
    @Req() req: RequestWithUser,
    @QueryParam('prefix') prefix: string = '',
    @QueryParam('type') type: string = '',
    @QueryParam('excludeVariants') excludeVariants: string = '',
    @QueryParam('templateType') templateType: string = '',
    @QueryParam('excludeRoles') excludeRoles: string = '',
    @QueryParam('decision') decision: string = '',
  ): Promise<ResponseData> {
    // Templates live in SUPPORTMANAGEMENT_NAMESPACE (e.g. CONTACTSUNDSVALL).
    // CASEDATA_NAMESPACE (e.g. SBK_MEX) is for errands only — used as fallback
    // for envs that don't have a supportmanagement namespace configured.
    const namespace = SUPPORTMANAGEMENT_NAMESPACE || CASEDATA_NAMESPACE;
    const baseUrl = `${this.SERVICE}/${MUNICIPALITY_ID}/templates`;
    const searchUrl = namespace ? `${baseUrl}?namespace=${namespace}` : baseUrl;

    const searchResult = await this.apiService.get<DetailedTemplateResponse[]>({ url: searchUrl }, req.user);

    const allTemplates = searchResult.data || [];

    let filteredTemplates = prefix ? allTemplates.filter((t: DetailedTemplateResponse) => t.identifier?.startsWith(prefix)) : allTemplates;

    const effectiveType = templateType || type;
    if (effectiveType) {
      filteredTemplates = filteredTemplates.filter((t: DetailedTemplateResponse) => {
        const metadataType = getMetadataValue(t, 'templateType');
        if (metadataType) return metadataType === effectiveType;
        const parts = t.identifier?.split('.') || [];
        return parts.length >= 2 && parts[1] === effectiveType;
      });
    }

    if (decision) {
      filteredTemplates = filteredTemplates.filter((t: DetailedTemplateResponse) => {
        const decisionMeta = t.metadata?.find(m => m.key === 'decision');
        const role = getMetadataValue(t, 'templateRole');
        // Exclude signatures, they are not selectable decision templates
        if (role === 'signature') return false;
        // No decision key = show in all categories, otherwise must match
        return !decisionMeta || decisionMeta.value === decision;
      });
    }

    const effectiveExcludeRoles = excludeRoles || excludeVariants;
    if (effectiveExcludeRoles) {
      const excludeList = effectiveExcludeRoles.split(',').map(v => v.trim());
      filteredTemplates = filteredTemplates.filter((t: DetailedTemplateResponse) => {
        const metadataRole = getMetadataValue(t, 'templateRole');
        if (metadataRole) return !excludeList.includes(metadataRole);
        const parts = t.identifier?.split('.') || [];
        return parts.length < 3 || !excludeList.includes(parts[2]);
      });
    }

    const latestByIdentifier = new Map<string, DetailedTemplateResponse>();
    for (const t of filteredTemplates) {
      if (!t.identifier) continue;
      const existing = latestByIdentifier.get(t.identifier);
      if (!existing || isCandidateNewer(t, existing)) {
        latestByIdentifier.set(t.identifier, t);
      }
    }
    filteredTemplates = Array.from(latestByIdentifier.values());

    const templatesWithContent = await Promise.all(
      filteredTemplates.map(async (t: DetailedTemplateResponse) => {
        if (t.content) {
          return t;
        }

        const detailUrl = `${this.SERVICE}/${MUNICIPALITY_ID}/templates/${t.identifier}`;
        const detailResult = await this.apiService.get<DetailedTemplateResponse>({ url: detailUrl }, req.user);
        return detailResult.data;
      }),
    );

    return { data: templatesWithContent, message: 'success' };
  }

  @Get('/templates/:identifier')
  @OpenAPI({ summary: 'Fetch a single template by identifier' })
  @UseBefore(authMiddleware)
  async getMessageTemplate(@Req() req: RequestWithUser, @Param('identifier') identifier: string): Promise<ResponseData> {
    const url = `${this.SERVICE}/${MUNICIPALITY_ID}/templates/${identifier}`;
    const res = await this.apiService.get<DetailedTemplateResponse>({ url }, req.user);
    return { data: res.data, message: 'success' };
  }
}

function getMetadataValue(template: DetailedTemplateResponse, key: string): string | undefined {
  return template.metadata?.find(m => m.key === key)?.value;
}
