export type WorkerAction = "activate-first" | "offer-update" | "ignore";

/**
 * Decides what to do when a service worker reaches the "installed" state.
 * - no controller when the page loaded → first install: activate right away
 * - page already had a controller        → update: let the teacher choose
 */
export function classifyWorkerInstall(
  state: ServiceWorkerState | string,
  hadControllerAtLoad: boolean,
  hasControllerNow: boolean,
): WorkerAction {
  if (state !== "installed") return "ignore";
  if (!hadControllerAtLoad) return "activate-first";
  if (hasControllerNow) return "offer-update";
  return "ignore";
}

export interface ServiceWorkerUpdateHandlers {
  onUpdateAvailable(worker: ServiceWorker): void;
  onReload(): void;
  onApplyFailed(): void;
}

export interface ServiceWorkerUpdateApi {
  applyUpdate(worker: ServiceWorker): void;
}

export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;
export const APPLY_UPDATE_TIMEOUT_MS = 3000;

/**
 * Registers sw.js and coordinates first-install activation and update notices.
 * Returns null outside production builds or when service workers are missing.
 */
export function initServiceWorkerUpdates(
  handlers: ServiceWorkerUpdateHandlers,
): ServiceWorkerUpdateApi | null {
  if (
    !import.meta.env.PROD ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    return null;
  }

  const hadControllerAtLoad = Boolean(navigator.serviceWorker.controller);
  let registration: ServiceWorkerRegistration | null = null;
  let reloading = false;
  let failureTimer: number | null = null;
  let offeredWorker: ServiceWorker | null = null;
  let trackedWorkers = new WeakSet<ServiceWorker>();
  let lastUpdateCheck = Date.now();

  const offerUpdate = (worker: ServiceWorker): void => {
    if (offeredWorker === worker) return;
    offeredWorker = worker;
    handlers.onUpdateAvailable(worker);
  };

  const trackWorker = (worker: ServiceWorker | null): void => {
    if (!worker || trackedWorkers.has(worker)) return;
    trackedWorkers.add(worker);

    const evaluate = (): void => {
      const action = classifyWorkerInstall(
        worker.state,
        hadControllerAtLoad,
        Boolean(navigator.serviceWorker.controller),
      );
      if (action === "activate-first") {
        try {
          worker.postMessage({ type: "SKIP_WAITING" });
        } catch {
          // Ignore; a reload will retry naturally.
        }
      } else if (action === "offer-update") {
        offerUpdate(worker);
      }
    };

    worker.addEventListener("statechange", evaluate);
    evaluate();
  };

  const register = async (): Promise<void> => {
    try {
      const swUrl = new URL("sw.js", document.baseURI).href;
      const scope = new URL("./", document.baseURI).pathname;
      registration = await navigator.serviceWorker.register(swUrl, { scope });

      if (registration.waiting) trackWorker(registration.waiting);
      if (registration.installing) trackWorker(registration.installing);

      registration.addEventListener("updatefound", () => {
        trackWorker(registration?.installing ?? null);
      });
    } catch {
      // Offline support is an enhancement; the timer still works without it.
    }
  };

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!reloading) return;
    reloading = false;
    if (failureTimer != null) {
      window.clearTimeout(failureTimer);
      failureTimer = null;
    }
    handlers.onReload();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    if (now - lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS) return;
    lastUpdateCheck = now;
    registration?.update().catch(() => undefined);
  });

  if (document.readyState === "complete") {
    void register();
  } else {
    window.addEventListener("load", () => void register(), { once: true });
  }

  return {
    applyUpdate(worker: ServiceWorker): void {
      if (reloading) return;
      reloading = true;
      if (failureTimer != null) window.clearTimeout(failureTimer);
      try {
        worker.postMessage({ type: "SKIP_WAITING" });
      } catch {
        reloading = false;
        handlers.onApplyFailed();
        return;
      }
      failureTimer = window.setTimeout(() => {
        failureTimer = null;
        if (!reloading) return;
        reloading = false;
        handlers.onApplyFailed();
      }, APPLY_UPDATE_TIMEOUT_MS);
    },
  };
}
