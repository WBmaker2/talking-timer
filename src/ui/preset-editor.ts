import {
  MAX_PRESET_MINUTES,
  MAX_USER_PRESET_LABEL,
  MIN_PRESET_MINUTES,
  createUserPresetId,
  sanitizeUserPreset,
} from "../domain/user-presets";
import type { UserPreset } from "../domain/types";
import { icon } from "./icons";

export interface PresetEditorRequest {
  mode: "create" | "edit";
  preset?: UserPreset;
}

/**
 * Modal editor for user-defined presets (name, minutes, kind). Mirrors the
 * sequence editor: validates locally, resolves with a sanitized draft, and
 * restores focus to the opener when closed.
 */
export class PresetEditorDialog {
  readonly element: HTMLDialogElement;
  private readonly titleEl: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private readonly nameError: HTMLElement;
  private readonly minutesInput: HTMLInputElement;
  private readonly minutesError: HTMLElement;
  private readonly kindSelect: HTMLSelectElement;
  private readonly saveButton: HTMLButtonElement;

  private editingId = "";
  private resolver: ((preset: UserPreset | null) => void) | null = null;
  private result: UserPreset | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor() {
    const dialog = document.createElement("dialog");
    dialog.className = "modal preset-editor-dialog";
    dialog.setAttribute("aria-labelledby", "preset-editor-title");
    dialog.innerHTML =
      `<div class="modal__panel preset-editor__panel">` +
      `<header class="sequence-editor__head">` +
      `<div><h2 class="modal__title" id="preset-editor-title">프리셋 만들기</h2>` +
      `<p class="modal__message sequence-editor__lede">홈 화면에 내 프리셋 타일로 추가돼요. 문구는 ‘문구와 공유’의 사용자 지정 문구를 함께 써요.</p></div>` +
      `<button type="button" class="btn btn--icon sequence-editor__x preset-editor__x" aria-label="프리셋 편집 닫기">${icon("close")}</button>` +
      `</header>` +
      `<div class="sequence-editor__body">` +
      `<div class="seq-field">` +
      `<label class="seq-field__label" for="preset-name">프리셋 이름</label>` +
      `<input class="seq-input" id="preset-name" type="text" maxlength="${MAX_USER_PRESET_LABEL}" autocomplete="off" aria-describedby="preset-name-help preset-name-error" />` +
      `<div class="seq-field__meta"><span class="seq-help" id="preset-name-help">예: 받아쓰기, 단어 시험</span><span class="char-count" id="preset-name-count">0/${MAX_USER_PRESET_LABEL}</span></div>` +
      `<p class="field-error" id="preset-name-error" role="alert" hidden></p>` +
      `</div>` +
      `<div class="seq-add__custom-row">` +
      `<div class="seq-field"><label class="seq-field__label" for="preset-minutes">시간 (분)</label>` +
      `<input class="seq-input seq-input--number" id="preset-minutes" type="number" inputmode="numeric" min="${MIN_PRESET_MINUTES}" max="${MAX_PRESET_MINUTES}" step="1" autocomplete="off" value="10" aria-describedby="preset-minutes-error" />` +
      `<p class="field-error" id="preset-minutes-error" role="alert" hidden></p></div>` +
      `<div class="seq-field"><label class="seq-field__label" for="preset-kind">종류</label>` +
      `<span class="select-wrap"><select id="preset-kind"><option value="focus">집중</option><option value="break">휴식</option></select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `</div>` +
      `<p class="field-error seq-form-error" id="preset-form-error" role="alert" hidden></p>` +
      `</div>` +
      `<div class="modal__actions sequence-editor__actions">` +
      `<button type="button" class="btn btn--outline preset-editor__cancel" id="preset-cancel">취소</button>` +
      `<button type="button" class="btn btn--primary preset-editor__save" id="preset-save">저장</button>` +
      `</div></div>`;
    document.body.append(dialog);

    this.element = dialog;
    this.titleEl = dialog.querySelector("#preset-editor-title") as HTMLElement;
    this.nameInput = dialog.querySelector("#preset-name") as HTMLInputElement;
    this.nameError = dialog.querySelector("#preset-name-error") as HTMLElement;
    this.minutesInput = dialog.querySelector("#preset-minutes") as HTMLInputElement;
    this.minutesError = dialog.querySelector("#preset-minutes-error") as HTMLElement;
    this.kindSelect = dialog.querySelector("#preset-kind") as HTMLSelectElement;
    this.saveButton = dialog.querySelector("#preset-save") as HTMLButtonElement;

    this.bind();
  }

  private bind(): void {
    const dialog = this.element;
    const close = (result: UserPreset | null): void => {
      if (!dialog.open) return;
      this.result = result;
      dialog.close(result ? "save" : "cancel");
    };

    (dialog.querySelector(".preset-editor__x") as HTMLButtonElement).addEventListener(
      "click",
      () => close(null),
    );
    (dialog.querySelector("#preset-cancel") as HTMLButtonElement).addEventListener(
      "click",
      () => close(null),
    );
    this.saveButton.addEventListener("click", () => {
      const preset = this.validateAndBuild();
      if (preset) close(preset);
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      close(null);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close(null);
    });
    dialog.addEventListener("close", () => this.handleClosed());

    const clearErrors = (): void => {
      this.clearError(this.nameError);
      this.clearError(this.minutesError);
      this.nameInput.removeAttribute("aria-invalid");
      this.minutesInput.removeAttribute("aria-invalid");
    };
    this.nameInput.addEventListener("input", () => {
      clearErrors();
      this.updateCount();
    });
    this.minutesInput.addEventListener("input", clearErrors);
    this.nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.saveButton.click();
      }
    });
  }

  open(request: PresetEditorRequest, opener?: HTMLElement | null): Promise<UserPreset | null> {
    if (this.element.open || this.resolver) return Promise.resolve(null);

    const source = request.preset;
    this.editingId =
      request.mode === "edit" && source ? source.id : createUserPresetId();
    this.titleEl.textContent =
      request.mode === "edit" ? "프리셋 편집" : "프리셋 만들기";
    this.nameInput.value = request.mode === "edit" && source ? source.label : "";
    this.minutesInput.value = String(source?.minutes ?? 10);
    this.kindSelect.value = source?.kind ?? "focus";
    this.clearError(this.nameError);
    this.clearError(this.minutesError);
    this.clearError(
      this.element.querySelector("#preset-form-error") as HTMLElement,
    );
    this.nameInput.removeAttribute("aria-invalid");
    this.minutesInput.removeAttribute("aria-invalid");
    this.updateCount();

    return new Promise<UserPreset | null>((resolve) => {
      this.resolver = resolve;
      this.result = null;
      const candidate =
        opener ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      this.previousFocus =
        candidate && candidate !== document.body ? candidate : null;
      this.element.showModal();
      this.nameInput.focus();
    });
  }

  private handleClosed(): void {
    const resolve = this.resolver;
    this.resolver = null;
    const result = this.result;
    this.result = null;
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous && previous.isConnected) {
      try {
        previous.focus({ preventScroll: true });
      } catch {
        // Best-effort focus restoration.
      }
    }
    resolve?.(result);
  }

  private updateCount(): void {
    const count = this.element.querySelector("#preset-name-count") as HTMLElement;
    count.textContent = `${this.nameInput.value.length}/${MAX_USER_PRESET_LABEL}`;
  }

  private clearError(element: HTMLElement): void {
    element.hidden = true;
    element.textContent = "";
  }

  private showError(element: HTMLElement, message: string): void {
    element.textContent = message;
    element.hidden = false;
  }

  private validateAndBuild(): UserPreset | null {
    this.clearError(this.nameError);
    this.clearError(this.minutesError);
    this.clearError(
      this.element.querySelector("#preset-form-error") as HTMLElement,
    );

    const label = this.nameInput.value.trim();
    if (label.length < 1 || label.length > MAX_USER_PRESET_LABEL) {
      this.nameInput.setAttribute("aria-invalid", "true");
      this.showError(
        this.nameError,
        `프리셋 이름은 1~${MAX_USER_PRESET_LABEL}자로 입력해 주세요.`,
      );
      this.nameInput.focus();
      return null;
    }

    const rawMinutes = this.minutesInput.value.trim();
    const minutes = Number(rawMinutes);
    if (
      rawMinutes === "" ||
      !Number.isInteger(minutes) ||
      minutes < MIN_PRESET_MINUTES ||
      minutes > MAX_PRESET_MINUTES
    ) {
      this.minutesInput.setAttribute("aria-invalid", "true");
      this.showError(
        this.minutesError,
        `시간은 ${MIN_PRESET_MINUTES}~${MAX_PRESET_MINUTES} 사이의 정수로 입력해 주세요.`,
      );
      this.minutesInput.focus();
      return null;
    }

    const kind = this.kindSelect.value === "break" ? "break" : "focus";
    const sanitized = sanitizeUserPreset({
      id: this.editingId,
      label,
      minutes,
      kind,
    });
    if (!sanitized) {
      this.showError(
        this.element.querySelector("#preset-form-error") as HTMLElement,
        "프리셋을 저장하지 못했어요. 입력값을 확인해 주세요.",
      );
      return null;
    }
    return sanitized;
  }
}
