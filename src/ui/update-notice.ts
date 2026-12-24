import { icon } from "./icons";

export interface UpdateNoticeHandlers {
  onApply(worker: ServiceWorker): void;
}

/**
 * Persistent, dismissible notice shown when a new service worker is waiting.
 * It never reloads the page on its own; the teacher chooses "새로고침".
 */
export class UpdateNotice {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly reloadButton: HTMLButtonElement;
  private readonly dismissButton: HTMLButtonElement;
  private worker: ServiceWorker | null = null;
  private applying = false;
  private failed = false;
  private dismissed = false;

  constructor(private readonly handlers: UpdateNoticeHandlers) {
    const element = document.createElement("aside");
    element.className = "update-notice";
    element.setAttribute("aria-label", "새 버전 안내");
    element.hidden = true;
    element.innerHTML =
      `<div class="update-notice__copy" role="status" aria-live="polite">` +
      `<strong class="update-notice__title"></strong>` +
      `<span class="update-notice__body"></span>` +
      `</div>` +
      `<div class="update-notice__actions">` +
      `<button type="button" class="btn btn--primary btn--small update-notice__reload">새로고침</button>` +
      `<button type="button" class="btn btn--icon btn--small update-notice__dismiss" aria-label="새 버전 안내 닫기">${icon("close")}</button>` +
      `</div>`;
    document.body.append(element);

    this.element = element;
    this.titleEl = element.querySelector(".update-notice__title") as HTMLElement;
    this.bodyEl = element.querySelector(".update-notice__body") as HTMLElement;
    this.reloadButton = element.querySelector(
      ".update-notice__reload",
    ) as HTMLButtonElement;
    this.dismissButton = element.querySelector(
      ".update-notice__dismiss",
    ) as HTMLButtonElement;

    this.reloadButton.addEventListener("click", () => this.handleReload());
    this.dismissButton.addEventListener("click", () => this.dismiss());
  }

  show(worker: ServiceWorker): void {
    if (this.dismissed) return;
    this.worker = worker;
    this.applying = false;
    this.failed = false;
    this.render();
    this.element.hidden = false;
    this.element.classList.add("is-visible");
  }

  markFailed(): void {
    this.applying = false;
    this.failed = true;
    this.render();
  }

  dismiss(): void {
    this.dismissed = true;
    this.element.classList.remove("is-visible");
    this.element.hidden = true;
  }

  private render(): void {
    if (this.failed) {
      this.titleEl.textContent = "새 버전을 적용하지 못했어요.";
      this.bodyEl.textContent =
        "페이지를 직접 새로고침해 주세요. 지금 타이머는 그대로 이어집니다.";
      this.reloadButton.textContent = "직접 새로고침";
    } else if (this.applying) {
      this.titleEl.textContent = "새 버전으로 바꾸는 중…";
      this.bodyEl.textContent = "잠시만 기다려 주세요.";
      this.reloadButton.textContent = "적용 중…";
    } else {
      this.titleEl.textContent = "새 버전이 준비됐어요.";
      this.bodyEl.textContent = "새로고침하면 최신 기능을 쓸 수 있어요.";
      this.reloadButton.textContent = "새로고침";
    }
  }

  private handleReload(): void {
    if (this.failed) {
      window.location.reload();
      return;
    }
    if (this.applying) return;
    const worker = this.worker;
    if (!worker) return;
    this.applying = true;
    this.render();
    this.handlers.onApply(worker);
  }
}
