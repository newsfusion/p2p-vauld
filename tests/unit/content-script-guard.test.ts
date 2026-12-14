import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The manifest injects the content script statically and
 * `sendToTab` injects it programmatically when a tab reports no listener.
 * Both copies can land in the same document, so only the first one may
 * register a message listener — otherwise every LOGIN/SUBMIT_OTP is executed
 * twice.
 */
describe("content script registration guard", () => {
  const addListener = vi.fn();

  function installChromeMock(): void {
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        onMessage: { addListener },
        sendMessage: vi.fn(),
      },
    };
  }

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    installChromeMock();
    delete (globalThis as Record<string, unknown>).__p2pContentScriptLoaded;

    vi.doMock("../../src/content/login.js", () => ({
      performLogin: vi.fn(),
      checkLoginState: vi.fn(),
      submitOtp: vi.fn(),
    }));
    vi.doMock("../../src/content/extractor.js", () => ({
      collectFinancialCandidates: vi.fn(),
    }));
    vi.doMock("../../src/content/html-cleanup.js", () => ({
      cleanHtml: vi.fn(),
      waitForPageReady: vi.fn(),
    }));
    vi.doMock("../../src/content/overlay-handling.js", () => ({
      dismissKnownOverlays: vi.fn(),
    }));
    vi.doMock("../../src/content/dashboard-link.js", () => ({
      clickDashboardLink: vi.fn(),
    }));
    vi.doMock("../../src/content/text-tree.js", () => ({
      getVisibleTextTree: vi.fn(),
      textTreeToString: vi.fn(),
      countTextNodes: vi.fn(),
    }));
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).chrome;
    delete (globalThis as Record<string, unknown>).__p2pContentScriptLoaded;
  });

  it("registers exactly one message listener per document", async () => {
    await import("../../src/content/index.js");
    expect(addListener).toHaveBeenCalledTimes(1);

    // Second injection into the same document (fresh module instance, shared
    // isolated-world globals).
    vi.resetModules();
    await import("../../src/content/index.js");

    expect(addListener).toHaveBeenCalledTimes(1);
    expect(
      (globalThis as Record<string, unknown>).__p2pContentScriptLoaded,
    ).toBe(true);
  });
});
