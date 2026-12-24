export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type InstallOutcome = "accepted" | "dismissed" | "unavailable";

/**
 * Captures the Chromium `beforeinstallprompt` event so Settings can offer an
 * explicit install button. Browsers without the event (for example iOS Safari)
 * keep the static browser-menu guidance instead.
 */
export class InstallManager {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private readonly listeners = new Set<() => void>();
  private standaloneQuery: MediaQueryList | null = null;

  constructor() {
    if (typeof window === "undefined") return;

    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.notify();
    });
    window.addEventListener("appinstalled", () => {
      this.deferredPrompt = null;
      this.notify();
    });

    if (typeof window.matchMedia === "function") {
      this.standaloneQuery = window.matchMedia("(display-mode: standalone)");
      const onChange = (): void => this.notify();
      if (typeof this.standaloneQuery.addEventListener === "function") {
        this.standaloneQuery.addEventListener("change", onChange);
      } else if (typeof this.standaloneQuery.addListener === "function") {
        this.standaloneQuery.addListener(onChange);
      }
    }
  }

  isStandalone(): boolean {
    if (typeof window === "undefined") return false;
    try {
      const mediaStandalone = this.standaloneQuery?.matches ?? false;
      const iosStandalone =
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      return mediaStandalone || iosStandalone;
    } catch {
      return false;
    }
  }

  canInstall(): boolean {
    return this.deferredPrompt !== null && !this.isStandalone();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    listener();
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((listener) => listener());
  }

  async promptInstall(): Promise<InstallOutcome> {
    const event = this.deferredPrompt;
    if (!event) return "unavailable";
    this.deferredPrompt = null;
    this.notify();
    try {
      await event.prompt();
      const choice = await event.userChoice;
      return choice.outcome === "accepted" ? "accepted" : "dismissed";
    } catch {
      return "unavailable";
    }
  }
}
