import { HttpException } from '@exceptions/HttpException';

import { AOT_MUNICIPALITY_IDS, MUNICIPALITY_ID } from '@/config';

/**
 * The municipalities whose permits this application handles, as the variable that names them lists them. It is
 * an allowlist rather than a hint: the municipality in the url of a render is what picks the copy of the
 * template, and the caller chooses it. An application whose variable names none handles only its own.
 */
const HANDLED_MUNICIPALITIES = new Set(
  (AOT_MUNICIPALITY_IDS ?? '')
    .split(',')
    .map(municipalityId => municipalityId.trim())
    .filter(Boolean),
);

const isHandledMunicipality = (municipalityId: string): boolean => municipalityId === MUNICIPALITY_ID || HANDLED_MUNICIPALITIES.has(municipalityId);

/**
 * The municipality a render goes to: the one the caller asks for, or this application's own when it asks for
 * none. A municipality the application does not handle is refused rather than passed on.
 */
export const renderMunicipality = (requested: string | undefined): string => {
  if (!requested) return MUNICIPALITY_ID!;
  if (!isHandledMunicipality(requested)) {
    throw new HttpException(400, `Municipality ${requested} is not handled by this application`);
  }
  return requested;
};
