/**
 * Tracks the tab ids of the windows a sync run opens.
 *
 * The ids live in `chrome.storage.session` because the service worker's memory
 * is gone after an MV3 restart — without the registry, a restart would leave
 * minimized sync windows behind, each with a logged-in platform session.
 */
import { createSerialQueue } from "../../shared/async-queue.js";
import { RUNTIME_NAMES } from "../../shared/runtime-names.js";
import { closeTab, chromeTabPort, type BrowserTabPort } from "./tab-session.js";

const SYNC_TABS_KEY = RUNTIME_NAMES.syncTabs;

/**
 * Read-modify-write on one session-storage entry — parallel syncs register and
 * unregister concurrently, and without serialization one update would clobber
 * the other and drop a still-open tab from the registry.
 */
const registryQueue = createSerialQueue();

async function readSyncTabIds(): Promise<number[]> {
  try {
    const stored = await chrome.storage.session.get(SYNC_TABS_KEY);
    const value = stored[SYNC_TABS_KEY];
    return Array.isArray(value)
      ? value.filter((id): id is number => typeof id === "number")
      : [];
  } catch {
    return [];
  }
}

async function writeSyncTabIds(tabIds: number[]): Promise<void> {
  if (tabIds.length === 0) {
    await chrome.storage.session.remove(SYNC_TABS_KEY);
    return;
  }
  await chrome.storage.session.set({ [SYNC_TABS_KEY]: tabIds });
}

export async function registerSyncTab(tabId: number): Promise<void> {
  await registryQueue.enqueue(async () => {
    try {
      const tabIds = await readSyncTabIds();
      if (tabIds.includes(tabId)) return;
      await writeSyncTabIds([...tabIds, tabId]);
    } catch {
      // Bookkeeping only — never fail a sync because of it.
    }
  });
}

export async function unregisterSyncTab(tabId: number): Promise<void> {
  await registryQueue.enqueue(async () => {
    try {
      const tabIds = await readSyncTabIds();
      if (!tabIds.includes(tabId)) return;
      await writeSyncTabIds(tabIds.filter((id) => id !== tabId));
    } catch {
      // Bookkeeping only — never fail a sync because of it.
    }
  });
}

/**
 * Closes every sync window still registered and clears the registry. Called
 * during recovery after a service-worker restart.
 */
export async function closeRegisteredSyncTabs(
  port: BrowserTabPort = chromeTabPort,
): Promise<number> {
  return registryQueue.enqueue(async () => {
    const tabIds = await readSyncTabIds();
    for (const tabId of tabIds) {
      await closeTab(tabId, port);
    }
    try {
      await writeSyncTabIds([]);
    } catch {
      // Best effort.
    }
    return tabIds.length;
  });
}
