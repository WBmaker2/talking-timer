export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
}

/**
 * Native modal <dialog> confirmation. showModal() supplies the inert
 * background and Esc handling; the extra Tab trap guarantees focus stays
 * between the two actions in every browser. Focus always returns to the
 * element that opened the dialog.
 */
export class ConfirmDialog {
  readonly element: HTMLDialogElement;
  private readonly titleEl: HTMLElement;
  private readonly messageEl: HTMLElement;
  private readonly cancelButton: HTMLButtonElement;
  private readonly confirmButton: HTMLButtonElement;
  private resolver: ((confirmed: boolean) => void) | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor() {
    const dialog = document.createElement("dialog");
    dialog.className = "modal confirm-dialog";
    dialog.setAttribute("aria-labelledby", "confirm-dialog-title");
    dialog.setAttribute("aria-describedby", "confirm-dialog-message");
    dialog.innerHTML =
      `<div class="modal__panel">` +
      `<h2 class="modal__title" id="confirm-dialog-title"></h2>` +
      `<p class="modal__message" id="confirm-dialog-message"></p>` +
      `<div class="modal__actions">` +
      `<button type="button" class="btn btn--outline confirm-dialog__cancel"></button>` +
      `<button type="button" class="btn btn--primary confirm-dialog__confirm"></button>` +
      `</div></div>`;
    document.body.append(dialog);

    this.element = dialog;
    this.titleEl = dialog.querySelector("#confirm-dialog-title") as HTMLElement;
    this.messageEl = dialog.querySelector("#confirm-dialog-message") as HTMLElement;
    this.cancelButton = dialog.querySelector(
      ".confirm-dialog__cancel",
    ) as HTMLButtonElement;
    this.confirmButton = dialog.querySelector(
      ".confirm-dialog__confirm",
    ) as HTMLButtonElement;

    this.cancelButton.addEventListener("click", () => this.close("cancel"));
    this.confirmButton.addEventListener("click", () => this.close("confirm"));

    // Esc: the cancel event fires before the browser closes the dialog.
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close("cancel");
    });
    dialog.addEventListener("close", () => this.handleClosed());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) this.close("cancel");
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === this.cancelButton || !dialog.contains(active)) {
          event.preventDefault();
          this.confirmButton.focus();
        }
      } else if (active === this.confirmButton || !dialog.contains(active)) {
        event.preventDefault();
        this.cancelButton.focus();
      }
    });
  }

  open(options: ConfirmOptions): Promise<boolean> {
    if (this.resolver || this.element.open) {
      // A second open request while one is active should never happen because
      // shortcuts and pointer events are blocked by the modal.
      return Promise.resolve(false);
    }

    return new Promise<boolean>((resolve) => {
      this.resolver = resolve;
      this.previousFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      this.titleEl.textContent = options.title;
      this.messageEl.textContent = options.message;
      this.cancelButton.textContent = options.cancelLabel ?? "취소";
      this.confirmButton.textContent = options.confirmLabel ?? "확인";
      this.confirmButton.classList.toggle("btn--danger", options.tone === "danger");
      this.confirmButton.classList.toggle("btn--primary", options.tone !== "danger");
      this.element.returnValue = "";
      this.element.showModal();
      // Destructive dialogs start on the safe action.
      this.cancelButton.focus();
    });
  }

  private close(result: "confirm" | "cancel"): void {
    if (!this.element.open) return;
    this.element.close(result);
  }

  private handleClosed(): void {
    const confirmed = this.element.returnValue === "confirm";
    const resolve = this.resolver;
    this.resolver = null;
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous && previous.isConnected) {
      try {
        previous.focus({ preventScroll: true });
      } catch {
        // Focus restoration is best-effort; the route change may remove it.
      }
    }
    resolve?.(confirmed);
  }
}
