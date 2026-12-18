import { AceScreenPopMessage } from './ace-jsapi.types';

/**
 * Work items are the errands Support Management hands to ACE when an email arrives (see
 * TeliaAceWorkItemService in api-service-support-management). Each carries a link to its errand,
 * contentUrl = <teliaAceWorkItemBaseUrl>/arende/<errandNumber>, which ACE would otherwise open in a
 * new tab of the ACE window.
 */

/**
 * ACE contact types a work item can come as. ACE delivers work items as email contacts: Sundsvall's
 * ACE sends currentContactsType 'emailserver', with the link in contentUrl and the system that created
 * the work item in workItemSource. Plain emails handled in ACE come the same way, so an email contact
 * only counts as a work item when it comes from Draken or carries a link.
 */
const EMAIL_CONTACT_TYPES = ['emailserver', 'email'];
/** Contact data keys that may hold the link sent with the work item, ignoring case. */
const URL_KEYS = ['contentUrl', 'url'];
/** Contact data key holding the system that created the work item, ignoring case. */
const SOURCE_KEY = 'workItemSource';
/** The workItemSource Support Management sends. */
const DRAKEN_SOURCE = 'draken';

const ERRAND_NUMBER_PATTERN = /^[A-Za-z0-9-]+$/;

export type AceWorkItemProblem = 'missing-url' | 'invalid-url';

export type AceWorkItem = { contactId: string } & (
  | { errandNumber: string; path: string }
  | { problem: AceWorkItemProblem; contactDataKeys: string[] }
);

const contactDataValue = (contactData: Record<string, unknown> | undefined, keys: string[]): string => {
  const wanted = keys.map((key) => key.toLowerCase());
  const entry = Object.entries(contactData ?? {}).find(
    ([name, value]) => wanted.includes(name.toLowerCase()) && value?.toString().trim()
  );
  return entry?.[1]?.toString().trim() ?? '';
};

const isWorkItem = (contactType: string, contactData: Record<string, unknown> | undefined): boolean => {
  if (!EMAIL_CONTACT_TYPES.includes(contactType)) {
    return false;
  }
  // A plain email handled in ACE has neither: it is not Draken's to open.
  return (
    contactDataValue(contactData, [SOURCE_KEY]).toLowerCase() === DRAKEN_SOURCE ||
    !!contactDataValue(contactData, URL_KEYS)
  );
};

/**
 * Returns the errand the link points at, as a path within the app, or null when the link does not
 * lead to an errand in this Draken. Only links to this Draken's own origin and base path are
 * followed, so an event can never load another site, or another drake, into the case worker's window.
 */
export const toErrandPath = (link: string, appBaseUrl: string): { errandNumber: string; path: string } | null => {
  let url: URL;
  let base: URL;
  try {
    url = new URL(link);
    base = new URL(appBaseUrl);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== base.origin) {
    return null;
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  const prefix = `${basePath}/arende/`;
  if (!url.pathname.startsWith(prefix)) {
    return null;
  }
  let errandNumber: string;
  try {
    errandNumber = decodeURIComponent(url.pathname.slice(prefix.length).replace(/\/$/, ''));
  } catch {
    return null;
  }
  if (!ERRAND_NUMBER_PATTERN.test(errandNumber)) {
    return null;
  }
  return { errandNumber, path: `/arende/${errandNumber}` };
};

/**
 * Interprets an ACE screen pop as a work item the case worker opened, or null when it is something
 * else (calls are handled by parseScreenPop). appBaseUrl is this Draken's origin and base path, see appURL().
 */
export const parseWorkItem = (message: AceScreenPopMessage | undefined, appBaseUrl: string): AceWorkItem | null => {
  const contact = message?.contact;
  const contactType = contact?.currentContactsType?.toLowerCase() ?? '';
  if (message?.popEvent !== 'afterNormalAccept' || !isWorkItem(contactType, contact?.contactData)) {
    return null;
  }
  const contactId = contact?.contactId?.toString() ?? '';
  if (!contactId) {
    return null;
  }
  // Only the names of the keys, never their values, so the log shows where ACE put the link.
  const contactDataKeys = Object.keys(contact?.contactData ?? {});
  const link = contactDataValue(contact?.contactData, URL_KEYS);
  if (!link) {
    return { contactId, problem: 'missing-url', contactDataKeys };
  }
  const errand = toErrandPath(link, appBaseUrl);
  return errand ? { contactId, ...errand } : { contactId, problem: 'invalid-url', contactDataKeys };
};
