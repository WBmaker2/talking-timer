import { icon } from "./icons";

const TOAST_DURATION_MS = 4500;
export const CAPTION_DURATION_MS = 5000;

/**
 * Global auto-hiding toast. The wrapper is a persistent polite live region;
 * text is changed inside it only when there is something to say.
 */
export class ToastHost {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly bubble: HTMLElement,
  ) {}

  show(message: string, duration = TOAST_DURATION_MS): void {
    if (this.timer) clearTimeout(this.timer);
    this.bubble.textContent = message;
    this.host.classList.add("is-visible");
    this.timer = setTimeout(() => this.hide(), duration);
  }

  hide(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.host.classList.remove("is-visible");
    this.bubble.textContent = "";
  }
}

/**
 * Subtitle banner for every TTS sentence. It lives outside the routed views,
 * so announcements are captioned even while the teacher visits Settings.
 * aria-live="polite" is intentionally on the text node only; the remaining
 * timer is never announced every second.
 */
export class CaptionBar {
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private token = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly textEl: HTMLElement,
  ) {}

  show(text: string, duration = CAPTION_DURATION_MS): void {
    if (!text) return;
    this.token += 1;
    const token = this.token;
    if (this.hideTimer) clearTimeout(this.hideTimer);

    this.host.classList.add("is-visible");
    if (this.textEl.textContent === text) {
      // Repeating the same sentence (for example the second "1분 남았습니다.")
      // needs a real DOM mutation so screen readers announce it again.
      this.textEl.textContent = "";
      queueMicrotask(() => {
        if (token === this.token) this.textEl.textContent = text;
      });
    } else {
      this.textEl.textContent = text;
    }

    this.hideTimer = setTimeout(() => {
      if (token === this.token) this.clear();
    }, duration);
  }

  clear(): void {
    this.token += 1;
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.host.classList.remove("is-visible");
    this.textEl.textContent = "";
  }
}

export function captionHostMarkup(): string {
  return (
    `<div class="caption-host" id="caption-host" data-caption-host>` +
    `<span class="caption-host__label" aria-hidden="true">${icon("volume")}<span>안내</span></span>` +
    `<p class="caption-host__text" id="caption-text" role="status" aria-live="polite" aria-atomic="true"></p>` +
    `</div>`
  );
}

export function toastHostMarkup(): string {
  return (
    `<div class="toast-region" id="toast-region" role="status" aria-live="polite" aria-atomic="true">` +
    `<div class="toast" data-toast></div></div>`
  );
}
