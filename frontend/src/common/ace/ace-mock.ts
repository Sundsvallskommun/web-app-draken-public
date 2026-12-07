import { appURL } from '@common/utils/app-url';

import { createFakeAceJsApi, FakeAceEvent } from './ace-fake-jsapi';
import { AceScreenPopMessage } from './ace-jsapi.types';

// Test person number from Skatteverket, not a real person (same as backend/src/tests/helpers/mock-data.ts).
const MOCK_PERSON_NUMBER = '199001012385';
// In the range PTS reserves for fiction, like the number in Telia's example.
const MOCK_PHONE_NUMBER = '+46701740635';
const CHANNEL_NAME = 'draken-ace-mock';

interface AceMockControls {
  screenPop: (personNumber?: string, phoneNumber?: string) => void;
  workItem: (errandNumberOrUrl?: string | null) => void;
  connect: () => void;
  disconnect: () => void;
}

declare global {
  interface Window {
    drakenAceMock?: AceMockControls;
  }
}

/**
 * Development-only stand-in for the ACE JS API, since ACE only accepts whitelisted https origins.
 * Enable with NEXT_PUBLIC_ACE_MOCK=true and trigger a call from the browser console of any Draken tab:
 *   drakenAceMock.screenPop()            // Skatteverket test person
 *   drakenAceMock.screenPop('19YYMMDDNNNN')
 *   drakenAceMock.screenPop('')           // caller who did not identify, known by phone number
 *   drakenAceMock.workItem('KC-00000001') // the case worker opens an email work item for the errand
 *   drakenAceMock.workItem('https://...') // ... with this link; null sends no link
 *   drakenAceMock.disconnect() / drakenAceMock.connect()
 * Events are shared between tabs, like a single ACE Interact session, so the tab that runs the
 * integration receives them wherever they are triggered.
 */
export const installAceMock = (): void => {
  if (window.ACE?.JSApi) {
    return;
  }
  const fake = createFakeAceJsApi();
  window.ACE = { JSApi: fake.jsApi };

  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);
  if (channel) {
    channel.onmessage = (e: MessageEvent<{ event: FakeAceEvent; payload?: unknown }>) =>
      fake.emit(e.data.event, e.data.payload);
  }
  const dispatch = (event: FakeAceEvent, payload?: unknown) => {
    fake.emit(event, payload);
    channel?.postMessage({ event, payload });
  };

  window.drakenAceMock = {
    // Shaped after Telia's afterNormalAccept example, with the identity replaced by a test person.
    screenPop: (personNumber = MOCK_PERSON_NUMBER, phoneNumber = MOCK_PHONE_NUMBER) => {
      if (personNumber && !/^\d{12}$/.test(personNumber)) {
        console.warn('[ACE-mock] ACE skickar personnumret som 12 siffror utan bindestreck (YYYYMMDDNNNN).');
      }
      console.info(
        fake.listenerCount('screenPop') > 0
          ? '[ACE-mock] Samtal skickat, hanteras i den här fliken.'
          : '[ACE-mock] Samtal skickat till fliken som har ACE-anslutningen. Om inget händer: ladda om alla Draken-flikar.'
      );
      const message: AceScreenPopMessage = {
        popEvent: 'afterNormalAccept',
        contact: {
          contactId: Date.now(),
          contactStatus: 'active',
          currentContactsType: 'ivr',
          contactData: {
            Ani: phoneNumber,
            contactSourceType: 'ivr',
            direction: 'incoming',
            media: 'call',
            ...(personNumber && { cid: personNumber }),
          },
        },
      };
      dispatch('screenPop', message);
    },
    // Shaped after the emailserver contact Sundsvall's ACE sends for a work item, with a fictional sender.
    workItem: (errandNumberOrUrl = 'KC-00000001') => {
      const link =
        errandNumberOrUrl && !/^https?:/i.test(errandNumberOrUrl)
          ? appURL(`/arende/${errandNumberOrUrl}`)
          : errandNumberOrUrl;
      const message: AceScreenPopMessage = {
        popEvent: 'afterNormalAccept',
        contact: {
          contactId: Date.now(),
          contactStatus: 'active',
          currentContactsType: 'emailserver',
          contactData: {
            emailHdrFrom: 'kund@example.com',
            emailHdrSubject: 'Nytt ärende i Draken',
            Errand: 'w01',
            workItem: 'Öppna ärendet i Draken',
            workItemSource: 'draken',
            ...(link && { contentUrl: link }),
            contactSourceType: 'emailserver',
            direction: 'incoming',
          },
        },
      };
      dispatch('screenPop', message);
    },
    connect: () => dispatch('connected'),
    disconnect: () => dispatch('disconnected'),
  };

  // Connected by the tab that runs the integration once it listens (see AceConnector), since the
  // fake, like ACE, does not repeat events to listeners that register later.
};
