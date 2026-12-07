'use client';

import { appURL } from '@common/utils/app-url';
import { appConfig } from '@config/appconfig';
import { useSnackbar } from '@sk-web-gui/react';
import { useConfigStore, useUserStore } from '@stores/index';
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { AceConfig, getAceConfig } from './ace-config';
import { markContactHandled } from './ace-handled-contacts';
import { AceJSApi, AceScreenPopMessage } from './ace-jsapi.types';
import { installAceMock } from './ace-mock';
import { ACE_CALLER_PARAM, createPendingCallers, removeStoredCallers } from './ace-pending-caller';
import { AceCaller, parseScreenPop } from './ace-screen-pop';
import { AceStatus, useAceStore } from './ace-store';
import { AceWorkItem, AceWorkItemProblem, parseWorkItem } from './ace-work-item';

const LOCK_NAME = 'draken-ace-jsapi';
const CHANNEL_NAME = 'draken-ace-status';

type ChannelMessage =
  | { type: 'status'; status: AceStatus }
  | { type: 'status-request' }
  | { type: 'errand-opened-in-leader'; errandNumber: string }
  | { type: 'work-item-opened-in-leader'; errandNumber: string }
  | { type: 'work-item-failed'; problem: AceWorkItemProblem };

/** How long a work item counts as opened, so that ACE repeating the pop does not load it again. */
const HANDLED_WORK_ITEM_TTL_MS = 60 * 1000;

let jsApiPromise: Promise<AceJSApi> | null = null;

/**
 * Logs an event from ACE in every environment, so the integration can be followed in the browser
 * console. Only what happened is logged, never the event's data. Logging must never stop an event
 * from being handled.
 */
const logAceEvent = (text: string) => {
  try {
    console.info(`[ACE] ${text}`);
  } catch {
    // Ignore: the event is handled anyway.
  }
};

/** The names of the event's contact data keys, never their values, so the log shows what ACE sent. */
const contactDataKeys = (message: AceScreenPopMessage | undefined): string =>
  Object.keys(message?.contact?.contactData ?? {}).join(', ') || 'inga';

const screenPopOutcome = (
  message: AceScreenPopMessage | undefined,
  caller: AceCaller | null,
  isNewContact: boolean
): string => {
  if (!caller) {
    return `ignorerad (nycklar: ${contactDataKeys(message)})`;
  }
  if (!isNewContact) {
    return 'ignorerad, kontakten har redan ett ärende';
  }
  if (caller.personNumber) {
    return 'skapar ärende för legitimerad uppringare';
  }
  return caller.phoneNumber ? 'skapar ärende med telefonnumret' : 'skapar tomt ärende, dolt nummer';
};

const workItemOutcome = (workItem: AceWorkItem, isNewContact: boolean): string => {
  if (!isNewContact) {
    return 'ignorerad, ärendet har redan öppnats';
  }
  if ('problem' in workItem) {
    // The keys, never their values, show where ACE put the link.
    const keys = workItem.contactDataKeys.join(', ') || 'inga';
    return `${workItem.problem === 'missing-url' ? 'länk saknas' : 'ogiltig länk'} (nycklar: ${keys})`;
  }
  return 'öppnar ärendet från länken';
};

const workItemFailedMessage = (problem: AceWorkItemProblem) =>
  `Ärendet du öppnade i ACE kunde inte öppnas i Draken eftersom ${
    problem === 'missing-url' ? 'länken till ärendet saknas' : 'länken till ärendet är ogiltig'
  }. Sök fram ärendet i översikten.`;

const workItemOpenedElsewhereMessage = (errandNumber: string) =>
  `Ärende ${errandNumber} från ACE har öppnats i den Draken-flik som är ansluten till ACE.`;

/**
 * Connection state of the loaded JS API, tracked for the life of the tab. The real bundle reports
 * a connection once, so a component that mounts again later (and registers new listeners) would
 * otherwise wait for an onConnected that never comes.
 */
let jsApiConnection: AceStatus = 'connecting';

const trackConnection = (jsApi: AceJSApi): AceJSApi => {
  const connected = () => {
    jsApiConnection = 'connected';
  };
  const disconnected = () => {
    jsApiConnection = 'disconnected';
  };
  jsApi.onConnected(connected);
  jsApi.onLoggedIn(connected);
  jsApi.onDisconnected(disconnected);
  jsApi.onLoggedOut(disconnected);
  jsApi.onServerConnectionDown(disconnected);
  jsApi.onPopupDisconnected?.(disconnected);
  return jsApi;
};

const popupsBlockedMessage = (errandNumber: string) =>
  `Ärende ${errandNumber} har skapats för det inkommande samtalet och öppnats i en annan Draken-flik. ` +
  'Tillåt popup-fönster för Draken så öppnas ärenden i en ny flik.';

/** Loads the JS API once per tab. The external bundle opens ACE's connector popup when it loads. */
const loadJsApi = (config: AceConfig): Promise<AceJSApi> => {
  jsApiPromise ??= new Promise<AceJSApi>((resolve, reject) => {
    if (window.ACE?.JSApi) {
      resolve(window.ACE.JSApi);
      return;
    }
    if (config.mode !== 'script') {
      reject(new Error('ACE JS API mock is not available'));
      return;
    }
    const script = document.createElement('script');
    script.src = config.scriptUrl;
    // Required by Telia for external use of the bundle (JSApi interface specification, chapter 4).
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () =>
      window.ACE?.JSApi ? resolve(window.ACE.JSApi) : reject(new Error('ACE JS API missing after load'));
    script.onerror = () => reject(new Error('ACE JS API could not be loaded'));
    document.head.appendChild(script);
  })
    .then(trackConnection)
    .catch((e) => {
      // Allow a later mount (e.g. after a reload of the leading tab) to try again.
      jsApiPromise = null;
      throw e;
    });
  return jsApiPromise;
};

/**
 * Runs the ACE Agent Interface integration in an instance that configures ACE (only Kontakt
 * Sundsvall sets NEXT_PUBLIC_ACE_ORIGIN/COMPANY): when a call is accepted in ACE Interact, a new
 * errand is created and opened in a new tab with the caller pre-filled as customer - by personal
 * number when identified in the IVR, otherwise by phone number, or left empty when the number is
 * hidden (see useAceCallerPrefill).
 *
 * Only one Draken tab at a time loads the JS API (Web Locks); the other tabs mirror its status.
 * Draken works as usual whenever ACE is not configured, cannot be loaded or is disconnected.
 */
export const AceConnector: React.FC = () => {
  const config = useRef(getAceConfig()).current;
  const username = useUserStore((s) => s.user.username);
  const municipalityId = useConfigStore((s) => s.municipalityId);
  const setStatus = useAceStore((s) => s.setStatus);
  const router = useRouter();
  const toastMessage = useSnackbar();

  // Event handlers registered with ACE read the latest values through this ref.
  const latest = useRef({ municipalityId, router, toastMessage });
  useEffect(() => {
    latest.current = { municipalityId, router, toastMessage };
  });

  const enabled = !!config && appConfig.isSupportManagement && !!username;

  useEffect(() => {
    removeStoredCallers();
    if (!enabled || !config) {
      setStatus('disabled');
      return;
    }

    setStatus('connecting');
    if (config.mode === 'mock' && process.env.NODE_ENV === 'development') {
      // Every tab gets drakenAceMock in its console; the mock forwards events to the leading tab.
      installAceMock();
    }

    let isLeader = false;
    let disposed = false;
    const removeListeners: (() => void)[] = [];
    // In-memory fallback for when storage is unavailable; markContactHandled covers reloads and other tabs.
    const handledContactIds = new Set<string>();
    const pendingCallers = createPendingCallers();
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

    const updateStatus = (status: AceStatus) => {
      setStatus(status);
      channel?.postMessage({ type: 'status', status } satisfies ChannelMessage);
    };

    const showWorkItemFailed = (problem: AceWorkItemProblem) =>
      latest.current.toastMessage({
        position: 'bottom',
        closeable: true,
        message: workItemFailedMessage(problem),
        status: 'error',
      });

    if (channel) {
      channel.onmessage = (event: MessageEvent<ChannelMessage>) => {
        if (isLeader && event.data?.type === 'status-request') {
          channel.postMessage({ type: 'status', status: useAceStore.getState().status } satisfies ChannelMessage);
        } else if (!isLeader && event.data?.type === 'status') {
          setStatus(event.data.status);
        } else if (!isLeader && event.data?.type === 'errand-opened-in-leader') {
          latest.current.toastMessage({
            position: 'bottom',
            closeable: true,
            message: popupsBlockedMessage(event.data.errandNumber),
            status: 'info',
          });
        } else if (!isLeader && event.data?.type === 'work-item-opened-in-leader') {
          latest.current.toastMessage({
            position: 'bottom',
            closeable: true,
            message: workItemOpenedElsewhereMessage(event.data.errandNumber),
            status: 'info',
          });
        } else if (!isLeader && event.data?.type === 'work-item-failed') {
          showWorkItemFailed(event.data.problem);
        }
      };
      channel.postMessage({ type: 'status-request' } satisfies ChannelMessage);
    }

    /**
     * Loads the work item's errand in this tab, the Draken tab connected to ACE, rather than in a new
     * tab or window: the case worker keeps working in the Draken window they already have open.
     */
    const openWorkItem = async (workItem: AceWorkItem) => {
      const { router, toastMessage } = latest.current;
      if ('problem' in workItem) {
        channel?.postMessage({ type: 'work-item-failed', problem: workItem.problem } satisfies ChannelMessage);
        showWorkItemFailed(workItem.problem);
        return;
      }
      // WarnIfUnsavedChanges patches router.push to reject when the case worker chooses to stay
      // on a page with unsaved changes.
      try {
        await router.push(workItem.path);
      } catch {
        toastMessage({
          position: 'bottom',
          closeable: true,
          message: `Ärende ${workItem.errandNumber} från ACE öppnades inte, eftersom du stannade kvar på sidan. Öppna det från översikten.`,
          status: 'info',
        });
        return;
      }
      // This tab need not be the one the case worker is looking at, so tell the other tabs.
      channel?.postMessage({
        type: 'work-item-opened-in-leader',
        errandNumber: workItem.errandNumber,
      } satisfies ChannelMessage);
      // Browsers may ignore this without a click, but where allowed it brings Draken to the front.
      window.focus();
    };

    const openErrandForCaller = async (caller: AceCaller) => {
      const { municipalityId, router, toastMessage } = latest.current;
      try {
        // Loaded on demand: importing the errand services statically from the app root changes the
        // module evaluation order and trips the existing file-upload <-> casedata-attachment-service cycle.
        const { initiateSupportErrand } = await import('@supportmanagement/services/support-errand-service');
        const errand = await initiateSupportErrand(municipalityId);
        const errandNumber: string | undefined = errand?.errandNumber;
        if (!errandNumber) {
          throw new Error('No errand number for new errand');
        }
        if (caller.personNumber || caller.phoneNumber) {
          pendingCallers.add(errandNumber, { personNumber: caller.personNumber, phoneNumber: caller.phoneNumber });
        }
        // ACE's own JS API popup already requires popups to be allowed for Draken, so this normally
        // opens a new tab even though it does not follow a click.
        const errandPath = `/arende/${errandNumber}?${ACE_CALLER_PARAM}=1`;
        const newTab = window.open(appURL(errandPath), '_blank');
        if (newTab) {
          newTab.opener = null;
          return;
        }
        // Popups blocked: open the errand in this tab instead and tell the other tabs, since this
        // tab (the one holding the lock) need not be the one the case worker is looking at.
        channel?.postMessage({ type: 'errand-opened-in-leader', errandNumber } satisfies ChannelMessage);
        // WarnIfUnsavedChanges patches router.push to reject when the case worker chooses to stay
        // on a page with unsaved changes.
        try {
          await router.push(errandPath);
        } catch {
          pendingCallers.remove(errandNumber);
          toastMessage({
            position: 'bottom',
            closeable: true,
            message: `Ärende ${errandNumber} har skapats för det inkommande samtalet men öppnades inte. Öppna det från översikten.`,
            status: 'info',
          });
        }
      } catch {
        toastMessage({
          position: 'bottom',
          closeable: true,
          message: 'Något gick fel när ett ärende skulle skapas för det inkommande samtalet',
          status: 'error',
        });
      }
    };

    const startAsLeader = async () => {
      isLeader = true;
      updateStatus('connecting');
      let jsApi: AceJSApi;
      try {
        jsApi = await loadJsApi(config);
      } catch {
        if (!disposed) {
          updateStatus('unavailable');
        }
        return;
      }
      if (disposed) {
        return;
      }
      // The JS API may have connected before this mount, e.g. when the effect runs again.
      updateStatus(jsApiConnection);
      // Which events this version of ACE's JS API offers, e.g. whether work items have one of their own.
      logAceEvent(
        `JS API-händelser: ${Object.keys(jsApi)
          .filter((key) => /^on[A-Z]/.test(key))
          .sort()
          .join(', ')}`
      );
      const connected = (event: string) => () => {
        logAceEvent(event);
        updateStatus('connected');
      };
      const disconnected = (event: string) => () => {
        logAceEvent(event);
        updateStatus('disconnected');
      };
      removeListeners.push(
        jsApi.onConnected(connected('onConnected')),
        jsApi.onLoggedIn(connected('onLoggedIn')),
        jsApi.onDisconnected(disconnected('onDisconnected')),
        jsApi.onLoggedOut(disconnected('onLoggedOut')),
        jsApi.onServerConnectionDown(disconnected('onServerConnectionDown')),
        jsApi.onOperationFailed((failure) =>
          logAceEvent(`onOperationFailed: ${failure?.function ?? 'okänd funktion'} (fel ${failure?.errorId ?? '?'})`)
        ),
        jsApi.onScreenPop((message) => {
          const caller = parseScreenPop(message);
          const workItem = caller ? null : parseWorkItem(message, appURL());
          if (workItem) {
            // ACE may repeat the pop; load the errand once. Opening the work item again later loads it again.
            // No in-memory fallback here: it would keep the work item from opening again for the whole session.
            const isNewWorkItem = markContactHandled(
              `work-item:${workItem.contactId}`,
              undefined,
              undefined,
              HANDLED_WORK_ITEM_TTL_MS
            );
            logAceEvent(
              `onScreenPop ${message?.popEvent ?? '?'} (${
                message?.contact?.currentContactsType ?? '?'
              }): ${workItemOutcome(workItem, isNewWorkItem)}`
            );
            if (isNewWorkItem) {
              void openWorkItem(workItem);
            }
            return;
          }
          // ACE may repeat the pop for the same contact; handle each contact once.
          const isNewContact =
            !!caller && !handledContactIds.has(caller.contactId) && markContactHandled(caller.contactId);
          logAceEvent(
            `onScreenPop ${message?.popEvent ?? '?'} (${
              message?.contact?.currentContactsType ?? '?'
            }): ${screenPopOutcome(message, caller, isNewContact)}`
          );
          if (!caller || !isNewContact) {
            return;
          }
          handledContactIds.add(caller.contactId);
          void openErrandForCaller(caller);
        })
      );
      if (jsApi.onPopupDisconnected) {
        removeListeners.push(jsApi.onPopupDisconnected(disconnected('onPopupDisconnected')));
      }
      if (config.mode === 'mock') {
        // The development mock plays ACE Interact logging in, now that this tab listens.
        window.drakenAceMock?.connect();
      }
    };

    // Hold the lock for as long as this tab is mounted; the next tab takes over when it is released.
    // Without Web Locks no tab can be sure it is the only one handling calls, and several leaders
    // would each create an errand per call, so ACE stays off rather than risk duplicates.
    let releaseLock: () => void = () => {};
    // Local only: another tab may hold the lock and work fine.
    const unavailable = () => {
      if (!disposed) {
        setStatus('unavailable');
      }
    };
    if (typeof navigator !== 'undefined' && navigator.locks) {
      navigator.locks
        .request(LOCK_NAME, () => {
          if (disposed) {
            return;
          }
          void startAsLeader();
          return new Promise<void>((resolve) => {
            releaseLock = resolve;
          });
        })
        .catch(unavailable);
    } else {
      unavailable();
    }

    return () => {
      disposed = true;
      removeListeners.forEach((remove) => remove());
      pendingCallers.close();
      releaseLock();
      channel?.close();
    };
    // config is fixed for the lifetime of the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, setStatus]);

  return null;
};
