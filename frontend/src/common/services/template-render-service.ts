import type { ApiResponse } from '@common/services/api-service';
import { apiService } from '@common/services/api-service';

import type { Render, TemplateSelector } from '../interfaces/template';

const renderedPdf = (
  route: string,
  identifier: string,
  parameters: { [key: string]: string | Object },
  municipalityId?: string
): Promise<string> =>
  apiService
    .post<ApiResponse<Render>, TemplateSelector>(route, { identifier, parameters, municipalityId })
    .then((res) => res.data.data.output);

/**
 * The municipality is the one whose copy of the template to render, and the errand's premises municipality is
 * what decides it. Left out, the render goes to the draken's own municipality, which is where every template
 * stands; a municipality that keeps no copy renders there too.
 */
export const renderTemplatePdf = (
  identifier: string,
  parameters: { [key: string]: string | Object },
  municipalityId?: string
): Promise<string> => renderedPdf('render/pdf', identifier, parameters, municipalityId);

const textOfBase64 = (value: string): string =>
  new TextDecoder().decode(Uint8Array.from(window.atob(value), (character) => character.charCodeAt(0)));

export const renderTemplateHtml = (identifier: string): Promise<string> =>
  apiService
    .post<ApiResponse<Render>, TemplateSelector>('render', { identifier, parameters: {} })
    .then((res) => textOfBase64(res.data.data.output));

/** Templating takes the template itself as base64; the HTML is UTF-8, which btoa alone cannot take. */
const base64OfText = (text: string): string =>
  window.btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCodePoint(byte)).join(''));

export const renderTemplatePdfPreview = (
  identifier: string,
  parameters: { [key: string]: string | Object },
  municipalityId?: string
): Promise<string> => renderedPdf('render/pdf/preview', identifier, parameters, municipalityId);
