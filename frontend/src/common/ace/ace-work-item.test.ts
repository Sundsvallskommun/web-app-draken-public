import { describe, expect, test } from 'vitest';

import { AceScreenPopMessage } from './ace-jsapi.types';
import { parseWorkItem, toErrandPath } from './ace-work-item';

const APP = 'https://draken.example.com/kontaktsundsvall';
const LINK = `${APP}/arende/KC-00000001`;

const workItemPop = (contactData: Record<string, string>, overrides: Partial<AceScreenPopMessage> = {}) => ({
  popEvent: 'afterNormalAccept',
  contact: { contactId: 264218330, currentContactsType: 'emailserver', contactData },
  ...overrides,
});

describe('toErrandPath', () => {
  test('returns the errand of a link to this Draken', () => {
    expect(toErrandPath(LINK, APP)).toEqual({ errandNumber: 'KC-00000001', path: '/arende/KC-00000001' });
    expect(toErrandPath(`${LINK}/`, `${APP}/`)).toEqual({ errandNumber: 'KC-00000001', path: '/arende/KC-00000001' });
    expect(toErrandPath('https://DRAKEN.example.com/kontaktsundsvall/arende/KC-1', APP)?.errandNumber).toBe('KC-1');
  });

  test('works without a base path', () => {
    expect(toErrandPath('http://localhost:3000/arende/KC-2', 'http://localhost:3000')?.path).toBe('/arende/KC-2');
  });

  test.each([
    ['another site', 'https://evil.example.org/kontaktsundsvall/arende/KC-1'],
    ['another port', 'https://draken.example.com:8443/kontaktsundsvall/arende/KC-1'],
    ['http instead of https', 'http://draken.example.com/kontaktsundsvall/arende/KC-1'],
    ['another drake', 'https://draken.example.com/lop/arende/KC-1'],
    ['a page that is not an errand', `${APP}/oversikt`],
    ['no errand number', `${APP}/arende/`],
    ['a deeper path', `${APP}/arende/KC-1/../../admin`],
    ['an encoded slash', `${APP}/arende/KC-1%2Fadmin`],
    ['javascript', 'javascript:alert(1)'],
    ['no URL at all', 'KC-00000001'],
  ])('rejects %s', (_, link) => {
    expect(toErrandPath(link, APP)).toBeNull();
  });
});

describe('parseWorkItem', () => {
  test('returns the errand of a work item the case worker opened', () => {
    expect(parseWorkItem(workItemPop({ contentUrl: LINK, workItemSource: 'draken' }), APP)).toEqual({
      contactId: '264218330',
      errandNumber: 'KC-00000001',
      path: '/arende/KC-00000001',
    });
  });

  test('finds the link whatever the case of its key', () => {
    expect(parseWorkItem(workItemPop({ ContentURL: LINK }), APP)).toMatchObject({ errandNumber: 'KC-00000001' });
    expect(parseWorkItem(workItemPop({ url: LINK }), APP)).toMatchObject({ errandNumber: 'KC-00000001' });
  });

  test('takes an email contact from Draken as a work item, also with contact type email', () => {
    const pop = workItemPop({ contentUrl: LINK });
    pop.contact.currentContactsType = 'email';
    expect(parseWorkItem(pop, APP)).toMatchObject({ errandNumber: 'KC-00000001' });

    const withoutLink = workItemPop({ WORKITEMSOURCE: 'draken' });
    expect(parseWorkItem(withoutLink, APP)).toMatchObject({ problem: 'missing-url' });
  });

  test('ignores an email that is not from Draken', () => {
    expect(parseWorkItem(workItemPop({ emailHdrSubject: 'Fråga' }), APP)).toBeNull();
    expect(parseWorkItem(workItemPop({ workItemSource: 'other' }), APP)).toBeNull();
  });

  test('reports a missing link, naming only the keys ACE sent', () => {
    expect(parseWorkItem(workItemPop({ workItemSource: 'draken', contentUrl: ' ' }), APP)).toEqual({
      contactId: '264218330',
      problem: 'missing-url',
      contactDataKeys: ['workItemSource', 'contentUrl'],
    });
  });

  test('reports a link that does not lead to an errand in this Draken', () => {
    expect(parseWorkItem(workItemPop({ contentUrl: 'https://evil.example.org/arende/KC-1' }), APP)).toMatchObject({
      problem: 'invalid-url',
    });
  });

  test.each([
    ['another pop event', workItemPop({ contentUrl: LINK }, { popEvent: 'endOfContact' })],
    ['a call', { ...workItemPop({ contentUrl: LINK }), contact: { contactId: 1, currentContactsType: 'ivr' } }],
    ['a chat', { ...workItemPop({}), contact: { contactId: 1, currentContactsType: 'chat' } }],
    ['no contact id', { ...workItemPop({}), contact: { contactId: '', currentContactsType: 'emailserver' } }],
    [
      'ACE asking before the work item is accepted',
      workItemPop({ contentUrl: LINK }, { popEvent: 'beforeNormalAccept' }),
    ],
    ['no message', undefined],
  ])('ignores %s', (_, message) => {
    expect(parseWorkItem(message as AceScreenPopMessage | undefined, APP)).toBeNull();
  });
});
