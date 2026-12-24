/**
 * Screen Wake Lock wrapper. One sentinel is held at a time; late-resolving
 * requests are discarded when a release happened in the meantime.
 */
export function isWakeLockSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  try {
    return "wakeLock" in navigator && typeof navigator.wakeLock?.request === "function";
  } catch {
    return false;
  }
}

export class WakeLockManager {
  private sentinel: WakeLockSentinel | null = null;
  private pending: Promise<boolean> | null = null;
  private requestId = 0;

  isSupported(): boolean {
    return isWakeLockSupported();
  }

  isHeld(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  acquire(): Promise<boolean> {
    if (!isWakeLockSupported()) return Promise.resolve(false);
    if (this.sentinel && !this.sentinel.released) return Promise.resolve(true);
    if (this.pending) return this.pending;

    const id = ++this.requestId;
    const request = navigator.wakeLock
      .request("screen")
      .then((sentinel) => {
        if (this.requestId !== id) {
          void sentinel.release().catch(() => undefined);
          return false;
        }
        this.sentinel = sentinel;
        sentinel.addEventListener("release", () => {
          if (this.sentinel === sentinel) this.sentinel = null;
        });
        return true;
      })
      .catch(() => false)
      .finally(() => {
        if (this.pending === request) this.pending = null;
      });

    this.pending = request;
    return request;
  }

  release(): void {
    this.requestId += 1;
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel) {
      void sentinel.release().catch(() => undefined);
    }
  }
}
