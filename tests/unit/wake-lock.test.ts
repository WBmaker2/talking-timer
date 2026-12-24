import { afterEach, describe, expect, it, vi } from "vitest";
import { WakeLockManager, isWakeLockSupported } from "../../src/platform/wake-lock";

class FakeSentinel extends EventTarget {
  released = false;
  releaseCount = 0;
  async release(): Promise<void> {
    this.releaseCount += 1;
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}

function stubWakeLock(request: (type: string) => Promise<FakeSentinel>): void {
  vi.stubGlobal("navigator", {
    wakeLock: { request: vi.fn(request) },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WakeLockManager", () => {
  it("reports unsupported when navigator.wakeLock is missing", async () => {
    vi.stubGlobal("navigator", {});
    expect(isWakeLockSupported()).toBe(false);
    const manager = new WakeLockManager();
    expect(manager.isSupported()).toBe(false);
    expect(await manager.acquire()).toBe(false);
    expect(manager.isHeld()).toBe(false);
    expect(() => manager.release()).not.toThrow();
  });

  it("acquires a screen lock, releases it, and can acquire again", async () => {
    const sentinels: FakeSentinel[] = [];
    const request = vi.fn(async (type: string) => {
      expect(type).toBe("screen");
      const sentinel = new FakeSentinel();
      sentinels.push(sentinel);
      return sentinel;
    });
    stubWakeLock(request);

    const manager = new WakeLockManager();
    expect(manager.isSupported()).toBe(true);
    expect(await manager.acquire()).toBe(true);
    expect(manager.isHeld()).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);

    // Already held: no duplicate request.
    expect(await manager.acquire()).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);

    manager.release();
    expect(sentinels[0]?.releaseCount).toBe(1);
    expect(manager.isHeld()).toBe(false);

    expect(await manager.acquire()).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(sentinels[1]?.released).toBe(false);
  });

  it("handles browser-initiated release (tab hidden) and re-acquires", async () => {
    const sentinels: FakeSentinel[] = [];
    stubWakeLock(async () => {
      const sentinel = new FakeSentinel();
      sentinels.push(sentinel);
      return sentinel;
    });
    const manager = new WakeLockManager();
    await manager.acquire();
    // Simulate the browser releasing the lock automatically.
    await sentinels[0]?.release();
    expect(manager.isHeld()).toBe(false);
    expect(await manager.acquire()).toBe(true);
    expect(sentinels).toHaveLength(2);
  });

  it("de-duplicates concurrent acquire calls", async () => {
    let resolveRequest!: (sentinel: FakeSentinel) => void;
    const request = vi.fn(
      () =>
        new Promise<FakeSentinel>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    stubWakeLock(request);
    const manager = new WakeLockManager();
    const first = manager.acquire();
    const second = manager.acquire();
    expect(request).toHaveBeenCalledTimes(1);
    const sentinel = new FakeSentinel();
    resolveRequest(sentinel);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(manager.isHeld()).toBe(true);
    expect(sentinel.released).toBe(false);
  });

  it("discards a late-resolving sentinel when released while pending", async () => {
    let resolveRequest!: (sentinel: FakeSentinel) => void;
    const request = vi.fn(
      () =>
        new Promise<FakeSentinel>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    stubWakeLock(request);
    const manager = new WakeLockManager();
    const pending = manager.acquire();
    manager.release();
    const sentinel = new FakeSentinel();
    resolveRequest(sentinel);
    expect(await pending).toBe(false);
    expect(sentinel.released).toBe(true);
    expect(manager.isHeld()).toBe(false);
    // A subsequent acquire works normally.
    const next = manager.acquire();
    const second = new FakeSentinel();
    resolveRequest(second);
    expect(await next).toBe(true);
    expect(second.released).toBe(false);
  });

  it("returns false instead of throwing when the request rejects", async () => {
    vi.stubGlobal("navigator", {
      wakeLock: {
        request: vi.fn(async () => {
          throw new Error("NotAllowedError");
        }),
      },
    });
    const manager = new WakeLockManager();
    expect(await manager.acquire()).toBe(false);
    expect(manager.isHeld()).toBe(false);
  });
});
