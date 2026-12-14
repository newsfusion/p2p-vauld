import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

function installChromeMock(): Map<string, unknown> {
  const sessionStorage = new Map<string, unknown>();
  (globalThis as Record<string, unknown>).chrome = {
    storage: {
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
  };
  return sessionStorage;
}

describe("sync tab registry", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).chrome;
  });

  it("tracks open sync tabs in session storage", async () => {
    const session = installChromeMock();
    const registry = await import(
      "../../src/background/sync/sync-tab-registry.js"
    );

    await registry.registerSyncTab(11);
    await registry.registerSyncTab(12);
    await registry.registerSyncTab(11);

    expect(session.get("p2p_sync_tabs")).toEqual([11, 12]);

    await registry.unregisterSyncTab(11);

    expect(session.get("p2p_sync_tabs")).toEqual([12]);
  });

  it("keeps concurrent register/unregister updates consistent", async () => {
    const session = installChromeMock();
    const registry = await import(
      "../../src/background/sync/sync-tab-registry.js"
    );

    await registry.registerSyncTab(31);

    // Parallel sync: one platform opens a window while another closes its own.
    // Both are read-modify-write on the same session entry.
    await Promise.all([
      registry.registerSyncTab(32),
      registry.unregisterSyncTab(31),
      registry.registerSyncTab(33),
    ]);

    expect(session.get("p2p_sync_tabs")).toEqual([32, 33]);
  });

  it("closes every registered window and clears the registry", async () => {
    const session = installChromeMock();
    const removeTab = vi.fn(async () => undefined);
    const registry = await import(
      "../../src/background/sync/sync-tab-registry.js"
    );

    await registry.registerSyncTab(21);
    await registry.registerSyncTab(22);

    // A service-worker restart loses the in-memory tab ids; only the session
    // registry can still close those windows.
    const closed = await registry.closeRegisteredSyncTabs({
      removeTab,
    } as unknown as Parameters<typeof registry.closeRegisteredSyncTabs>[0]);

    expect(closed).toBe(2);
    expect(removeTab).toHaveBeenCalledWith(21);
    expect(removeTab).toHaveBeenCalledWith(22);
    expect(session.get("p2p_sync_tabs")).toBeUndefined();
  });
});
