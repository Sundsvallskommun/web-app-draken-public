import { mockEnv } from '../../../src/tests/mock-env';

export interface ScreenPopOptions {
  /** Sent as contactData.cid, where Sundsvall's ACE puts it; null leaves the caller unidentified. */
  personNumber?: string | null;
  /** Sent as contactData.Ani, the calling number; null hides the number. */
  phoneNumber?: string | null;
  popEvent?: string;
  contactType?: string;
  contactId?: number;
}

let nextContactId = 264218330;

/**
 * Builds an ACE screen pop message shaped after Telia's afterNormalAccept example, with the
 * identity replaced by a Skatteverket test person. Defaults describe the call Draken acts on:
 * an accepted IVR call from a caller identified with BankID, calling from a fictional number. Each message gets a new contactId
 * unless one is given.
 */
export const screenPopMessage = ({
  personNumber = mockEnv.mockPersonNumber,
  phoneNumber = mockEnv.mockPhoneNumberCountryCode,
  popEvent = 'afterNormalAccept',
  contactType = 'ivr',
  contactId = nextContactId++,
}: ScreenPopOptions = {}) => ({
  popEvent,
  contact: {
    contactId,
    contactStatus: 'active',
    currentContactsType: contactType,
    contactData: {
      ...(phoneNumber === null ? {} : { Ani: phoneNumber }),
      Entrance: 'E2E',
      contactSourceType: contactType,
      direction: 'incoming',
      media: 'call',
      ...(personNumber === null ? {} : { cid: personNumber }),
    },
  },
});

export interface WorkItemOptions {
  /** Sent as contactData.contentUrl, the link Support Management sends with the work item; null sends none. */
  url?: string | null;
  /** Sent as contactData.workItemSource; null sends none, as for a plain email handled in ACE. */
  source?: string | null;
  contactType?: string;
  contactId?: number;
}

/**
 * Builds the ACE screen pop for a work item the case worker opens, shaped after the one Sundsvall's
 * ACE sends: an emailserver contact carrying what Support Management sent (AddWorkItemRequest), with
 * a fictional sender. Each message gets a new contactId unless one is given.
 */
export const workItemMessage = ({
  url = null,
  source = 'draken',
  contactType = 'emailserver',
  contactId = nextContactId++,
}: WorkItemOptions) => ({
  popEvent: 'afterNormalAccept',
  contact: {
    contactId,
    contactStatus: 'active',
    currentContactsType: contactType,
    contactData: {
      emailHdrFrom: 'kund@example.com',
      emailHdrSubject: 'Nytt ärende i Draken',
      Errand: 'w01',
      workItem: 'Öppna ärendet i Draken',
      ...(source === null ? {} : { workItemSource: source }),
      ...(url === null ? {} : { contentUrl: url }),
      contactSourceType: contactType,
      direction: 'incoming',
    },
  },
});
