import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformCatalogEntry, StoredSyncRun } from "../../src/shared/types/index.js";

const createSyncRunMock = vi.fn();
const updateSyncRunMock = vi.fn();
const updatePlatformProgressMock = vi.fn();
const getLatestSyncRunMock = vi.fn();
const getLatestMetricsMock = vi.fn();
const listFinancialDataPlatformIdsMock = vi.fn();
const listCredentialPlatformIdsMock = vi.fn();
const runSyncMock = vi.fn();
const cleanupStaleSyncRunsMock = vi.fn();
const clearPersistedPendingExtractionChoiceMock = vi.fn();
const getPersistedPendingExtractionChoiceMock = vi.fn();
const lockSessionMock = vi.fn();
const stopOffscreenHeartbeatMock = vi.fn(async () => undefined);

const platform: PlatformCatalogEntry = {
  id: "mintos",
  name: "Mintos",
  enabled: true,
  strategy: "universal",
  domains: ["mintos.test"],
  login: {
    entryUrl: "https://mintos.test/login",
    usernameSelectors: ["#email"],
    passwordSelectors: ["#password"],
    submitSelectors: ["button"],
    otpSelectors: [],
    postLoginIndicators: [".dashboard"],
  },
  dashboard: {
    portfolioValueSelectors: [".portfolio"],
    freeCashSelectors: [".cash"],
    netAnnualReturnSelectors: [".yield"],
  },
};

function installChromeMocks() {
  const sessionStorage = new Map<string, unknown>();
  const onMessageAddListener = vi.fn();

  (globalThis as Record<string, unknown>).chrome = {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: onMessageAddListener },
      sendMessage: vi.fn().mockResolvedValue(undefined),
      getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
      getManifest: vi.fn(() => ({ version: "0.12.83" })),
    },
    action: {
      onClicked: { addListener: vi.fn() },
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setTitle: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
    },
    alarms: {
      onAlarm: { addListener: vi.fn() },
      create: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    storage: {
      local: {
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined),
      },
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStorage.get(key) })),
        set: vi.fn(async (values: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(values)) {
            sessionStorage.set(key, value);
          }
        }),
        remove: vi.fn(async (key: string) => {
          sessionStorage.delete(key);
        }),
      },
    },
    tabs: {
      query: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockResolvedValue(undefined),
    },
    windows: {
      update: vi.fn().mockResolvedValue(undefined),
    },
  };

  return { onMessageAddListener };
}

async function settleAsyncWork(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let latestRunState: StoredSyncRun["state"] = "running";
let latestPlatformProgress: StoredSyncRun["platformProgress"] = {};

function setLatestRun(
  platformProgress: StoredSyncRun["platformProgress"],
  state: StoredSyncRun["state"] = "running",
): void {
  latestPlatformProgress = platformProgress;
  latestRunState = state;
  getLatestSyncRunMock.mockImplementation(async (): Promise<StoredSyncRun> => ({
    runId: (createSyncRunMock.mock.calls[0]?.[0] as string | undefined) ?? "run-1",
    state: latestRunState,
    startedAt: "2026-06-08T10:00:00.000Z",
    platformProgress: latestPlatformProgress,
  }));
}

describe("background sync run finalization", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    installChromeMocks();

    createSyncRunMock.mockResolvedValue(undefined);
    updateSyncRunMock.mockResolvedValue(undefined);
    updatePlatformProgressMock.mockResolvedValue(undefined);
    getLatestMetricsMock.mockResolvedValue([]);
    listFinancialDataPlatformIdsMock.mockResolvedValue([]);
    listCredentialPlatformIdsMock.mockResolvedValue(["mintos"]);
    runSyncMock.mockResolvedValue(undefined);
    cleanupStaleSyncRunsMock.mockResolvedValue(undefined);
    clearPersistedPendingExtractionChoiceMock.mockResolvedValue(undefined);
    getPersistedPendingExtractionChoiceMock.mockResolvedValue(undefined);
    lockSessionMock.mockResolvedValue(undefined);
    setLatestRun({ mintos: "success" });

    vi.doMock("../../src/shared/platforms/index.js", () => ({
      getPlatformCatalog: vi.fn(() => [platform]),
    }));
    vi.doMock("../../src/background/sync-targets.js", () => ({
      resolveSyncTargets: vi.fn(() => [platform]),
    }));
    vi.doMock("../../src/background/db-proxy.js", () => ({
      createSyncRun: (...args: unknown[]) => createSyncRunMock(...args),
      updateSyncRun: (...args: unknown[]) => updateSyncRunMock(...args),
      updatePlatformProgress: (...args: unknown[]) =>
        updatePlatformProgressMock(...args),
      getLatestSyncRun: () => getLatestSyncRunMock(),
      getLastSuccessfulSyncAt: vi.fn(async () => null),
      getLatestMetrics: () => getLatestMetricsMock(),
      getExportData: vi.fn(),
      createFinancialBackup: vi.fn(),
      listFinancialDataPlatformIds: () => listFinancialDataPlatformIdsMock(),
      getPlatformBatchHistory: vi.fn(),
      saveCredentials: vi.fn(),
      getCredentials: vi.fn(),
      deleteCredentials: vi.fn(),
      getSettings: vi.fn(async () => ({
        privacyModeEnabled: false,
        stealthModeEnabled: true,
        debugModeEnabled: false,
        parallelSyncEnabled: false,
        disabledPlatformIds: [],
        language: "en",
        syncReminderDays: 7,
        sessionTimeoutMinutes: 0,
        historyRetentionDays: 0,
        geminiActivationBannerDismissed: false,
      })),
      saveSettings: vi.fn(),
      listCredentialPlatformIds: () => listCredentialPlatformIdsMock(),
      listCredentialStatus: vi.fn(async () => []),
      pruneOldData: vi.fn(),
    cleanupStaleSyncRuns: (...args: unknown[]) => cleanupStaleSyncRunsMock(...args),
      revertPlatformBatch: vi.fn(),
      restoreFinancialBackup: vi.fn(),
    }));
    vi.doMock("../../src/background/sync.js", () => ({
      runSync: (...args: unknown[]) => runSyncMock(...args),
    }));
    vi.doMock("../../src/shared/crypto/index.js", () => ({
      encrypt: vi.fn(),
      credentialAad: vi.fn((platformId: string, field: string) => `${platformId}:${field}`),
    }));
    vi.doMock("../../src/background/keystore.js", () => ({
      getEncryptionKey: vi.fn(async () => ({ key: "test-key" })),
      hasInvisibleKey: vi.fn(async () => false),
      initInvisibleKey: vi.fn(),
      hasMasterPassword: vi.fn(async () => false),
      lockSession: () => lockSessionMock(),
      setupMasterPassword: vi.fn(),
      unlockWithMasterPassword: vi.fn(async () => false),
      resetSessionTimeout: vi.fn(),
      SESSION_TIMEOUT_ALARM_NAME: "session-timeout",
    }));
    vi.doMock("../../src/background/credential-prefill.js", () => ({
      clearCredentialPrefill: vi.fn(async () => undefined),
      getCredentialPrefill: vi.fn(async () => ""),
      removeUnsafeCredentialPrefill: vi.fn(async () => undefined),
      saveCredentialPrefill: vi.fn(),
    }));
    vi.doMock("../../src/background/sender-validation.js", () => ({
      assertBackgroundMessageSender: vi.fn(),
    }));
    vi.doMock("../../src/background/sync/extraction-choice-action.js", () => ({
      resolvePendingExtractionChoice: vi.fn(() => true),
      getPersistedPendingExtractionChoice: (...args: unknown[]) =>
        getPersistedPendingExtractionChoiceMock(...args),
      clearPersistedPendingExtractionChoice: (...args: unknown[]) =>
        clearPersistedPendingExtractionChoiceMock(...args),
    }));
    vi.doMock("../../src/background/sync/manual-action.js", () => ({
      resolvePendingManualAction: vi.fn(async () => true),
      getPersistedPendingManualAction: vi.fn(async () => undefined),
      clearPersistedPendingManualAction: vi.fn(async () => undefined),
    }));
    vi.doMock("../../src/background/platform-modes.js", () => ({
      updateStoredPlatformModes: vi.fn(),
    }));
    vi.doMock("../../src/background/offscreen-manager.js", () => ({
      acquireOffscreenLease: vi.fn(async () => vi.fn(async () => undefined)),
      closeManagedOffscreenDocumentIfIdle: vi.fn(),
      startOffscreenHeartbeat: vi.fn(),
      stopOffscreenHeartbeat: () => stopOffscreenHeartbeatMock(),
    }));
    vi.doMock("../../src/background/demo-clock.js", () => ({
      createDemoTimestampProvider: vi.fn(),
      reserveNextDemoSyncIndex: vi.fn(),
    }));
    vi.doMock("../../src/shared/demo.js", () => ({
      DEMO_PLATFORM_IDS: [],
      getDemoCredentialStatus: vi.fn(() => []),
      isDemoModeEnabled: false,
    }));
    vi.doMock("../../src/background/storage-migrations.js", () => ({
      runStorageMigrations: vi.fn(async () => ({ appliedVersions: [] })),
    }));
    vi.doMock("../../src/background/sync-reminder.js", () => ({
      getSyncingBadgeState: vi.fn(() => ({ text: "SYNC", title: "Syncing" })),
      getSyncReminderBadgeState: vi.fn(() => ({ text: "", title: "" })),
      SYNC_REMINDER_ALARM: "sync-reminder",
    }));
    vi.doMock("../../src/shared/ai/gemini.js", () => ({
      checkGeminiAvailability: vi.fn(async () => ({ status: "unavailable" })),
      triggerGeminiDownload: vi.fn(),
    }));
    vi.doMock("../../src/shared/ai/provider.js", () => ({
      getPromptApiLanguageModel: vi.fn(() => undefined),
      PROMPT_API_TEXT_LANGUAGE_OPTIONS: [],
    }));
    vi.doMock("../../src/shared/logger.js", () => ({
      createLogger: vi.fn(() => ({
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      })),
    }));
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).chrome;
  });

  async function startSync(): Promise<{
    listener: (message: unknown, sender: unknown, respond: unknown) => void;
    runId: string;
  }> {
    await import("../../src/background/index.js");
    const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
    const listener = (
      chromeApi.runtime.onMessage.addListener as unknown as ReturnType<typeof vi.fn>
    ).mock.calls[0]?.[0];
    listener(
      { type: "START_SYNC", payload: {} },
      { url: "chrome-extension://test/dashboard.html" },
      vi.fn(),
    );
    await settleAsyncWork();
    return {
      listener,
      runId: createSyncRunMock.mock.calls[0]?.[0] as string,
    };
  }

  it("keeps a completed run completed when status polling races finalization", async () => {
    const blockMetrics = deferred();
    getLatestMetricsMock.mockImplementationOnce(async () => {
      await blockMetrics.promise;
      return [];
    });

    const { listener, runId } = await startSync();
    expect(updateSyncRunMock).toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ state: "completed" }),
    );

    // The task is parked inside its finally block: the run's abort controller
    // is already gone while the active-run marker is still set.
    setLatestRun({ mintos: "success" }, "completed");
    const statusResponse = vi.fn();
    listener(
      { type: "GET_SYNC_STATUS" },
      { url: "chrome-extension://test/dashboard.html" },
      statusResponse,
    );
    await settleAsyncWork();

    expect(updateSyncRunMock).not.toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ state: "failed" }),
    );
    const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
    expect(chromeApi.runtime.sendMessage).not.toHaveBeenCalledWith({
      type: "SYNC_PROGRESS",
      payload: expect.objectContaining({ type: "sync_failed" }),
    });
    expect(statusResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        run: expect.objectContaining({ state: "completed" }),
      }),
    );

    blockMetrics.resolve();
    await settleAsyncWork();
  });

  it("tells the UI the sync ended when the run dies with an error", async () => {
    runSyncMock.mockRejectedValue(new Error("Offscreen document unavailable"));

    const { runId } = await startSync();

    const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
    expect(chromeApi.runtime.sendMessage).toHaveBeenCalledWith({
      type: "SYNC_PROGRESS",
      payload: expect.objectContaining({
        type: "sync_failed",
        runId,
        message: "Offscreen document unavailable",
      }),
    });
    expect(updateSyncRunMock).toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ state: "failed" }),
    );
  });

  it("tells the UI the sync failed even when cancelling queued platforms cannot be persisted", async () => {
    const finishRun = deferred();
    runSyncMock.mockImplementationOnce(async () => {
      await finishRun.promise;
      throw new Error("Offscreen document unavailable");
    });

    const { listener, runId } = await startSync();
    const queueResponse = vi.fn();
    listener(
      { type: "START_SYNC", payload: {} },
      { url: "chrome-extension://test/dashboard.html" },
      queueResponse,
    );
    await settleAsyncWork();
    expect(queueResponse).toHaveBeenCalledWith({
      runId,
      queued: true,
      queuedPlatformIds: ["mintos"],
    });

    updatePlatformProgressMock.mockRejectedValueOnce(new Error("DB unavailable"));
    finishRun.resolve();
    await settleAsyncWork();

    expect(updatePlatformProgressMock).toHaveBeenCalledWith(runId, "mintos", "cancelled");
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "SYNC_PROGRESS",
      payload: expect.objectContaining({
        type: "sync_failed",
        runId,
        message: "Offscreen document unavailable",
      }),
    });
  });

  it("runs the runtime cleanup for a finished run whose cleanup never happened", async () => {
    // Worker restart between the terminal DB write and the cleanup: the run is
    // already "completed", but keepalive alarm, badge and heartbeat are still
    // running and only this recovery pass can stop them.
    setLatestRun({ mintos: "success" }, "completed");
    const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
    await chromeApi.storage.session.set({ p2p_active_sync: "run-1" });

    await import("../../src/background/index.js");
    const listener = (
      chromeApi.runtime.onMessage.addListener as unknown as ReturnType<typeof vi.fn>
    ).mock.calls[0]?.[0];
    listener(
      { type: "GET_SYNC_STATUS" },
      { url: "chrome-extension://test/dashboard.html" },
      vi.fn(),
    );
    await settleAsyncWork();

    expect(updateSyncRunMock).not.toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ state: "failed" }),
    );
    expect(chromeApi.alarms.clear).toHaveBeenCalledWith("p2p_sync_keepalive");
    expect(stopOffscreenHeartbeatMock).toHaveBeenCalled();
    expect(chromeApi.runtime.sendMessage).toHaveBeenCalledWith({
      type: "SYNC_PROGRESS",
      payload: expect.objectContaining({
        type: "sync_complete",
        runId: "run-1",
      }),
    });
    await expect(
      chromeApi.storage.session.get("p2p_active_sync"),
    ).resolves.toEqual({ p2p_active_sync: undefined });
  });

  it("settles a run in which every platform failed as failed", async () => {
    setLatestRun({ mintos: "failed_login", debitum: "failed_extract" });

    const { runId } = await startSync();

    expect(updateSyncRunMock).toHaveBeenCalledWith(
      runId,
      expect.objectContaining({
        state: "failed",
        message: "All platforms failed",
      }),
    );
    expect(updateSyncRunMock).not.toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ state: "completed" }),
    );
    const chromeApi = (globalThis as { chrome: typeof chrome }).chrome;
    expect(chromeApi.runtime.sendMessage).toHaveBeenCalledWith({
      type: "SYNC_PROGRESS",
      payload: expect.objectContaining({
        type: "sync_failed",
        runId,
        message: "All platforms failed",
      }),
    });
  });

  it("still completes a run in which at least one platform succeeded", async () => {
    setLatestRun({ mintos: "success", debitum: "failed_extract" });

    const { runId } = await startSync();

    expect(updateSyncRunMock).toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ state: "completed" }),
    );
    expect(updateSyncRunMock).not.toHaveBeenCalledWith(
      runId,
      expect.objectContaining({ state: "failed" }),
    );
  });
});
