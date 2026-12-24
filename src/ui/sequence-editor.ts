import {
  BUILT_IN_PRESETS,
  isBuiltInPresetId,
} from "../domain/presets";
import {
  MAX_SEQUENCE_LABEL,
  MAX_SEQUENCE_REPEAT,
  MAX_SEQUENCE_STEPS,
  MAX_STEP_LABEL,
  createBuiltInSequenceStep,
  createCustomSequenceStep,
  createSequenceId,
  moveStepTo,
  sanitizeSequenceStep,
  sanitizeUserSequenceTemplate,
  stepRepeat,
} from "../domain/sequences";
import type {
  SequenceStep,
  SequenceTemplate,
  TimerKind,
} from "../domain/types";
import { escapeHtml } from "./html";
import { icon } from "./icons";

export interface SequenceEditorRequest {
  mode: "create" | "edit" | "duplicate";
  template?: SequenceTemplate;
}

/**
 * Modal editor for user rhythm sequences. It validates locally and resolves
 * with a sanitized SequenceTemplate draft; saving to storage is the caller's
 * job (only after the dialog has restored focus).
 */
export class SequenceEditorDialog {
  readonly element: HTMLDialogElement;
  private readonly nameInput: HTMLInputElement;
  private readonly nameError: HTMLElement;
  private readonly formError: HTMLElement;
  private readonly stepsList: HTMLElement;
  private readonly stepsCount: HTMLElement;
  private readonly addPresetSelect: HTMLSelectElement;
  private readonly addRepeatInput: HTMLInputElement;
  private readonly addCustomBox: HTMLElement;
  private readonly addLabelInput: HTMLInputElement;
  private readonly addMinutesInput: HTMLInputElement;
  private readonly addKindSelect: HTMLSelectElement;
  private readonly addError: HTMLElement;
  private readonly addButton: HTMLButtonElement;
  private readonly saveButton: HTMLButtonElement;

  private steps: SequenceStep[] = [];
  private dragIndex: number | null = null;
  private editingId = "";
  private resolver: ((template: SequenceTemplate | null) => void) | null = null;
  private result: SequenceTemplate | null = null;
  private previousFocus: HTMLElement | null = null;

  constructor() {
    const dialog = document.createElement("dialog");
    dialog.className = "modal sequence-editor-dialog";
    dialog.setAttribute("aria-labelledby", "sequence-editor-title");
    dialog.innerHTML =
      `<div class="modal__panel sequence-editor__panel">` +
      `<header class="sequence-editor__head">` +
      `<div><h2 class="modal__title" id="sequence-editor-title">수업 리듬 만들기</h2>` +
      `<p class="modal__message sequence-editor__lede">여러 단계를 이어서 자동으로 진행해요. 단계는 최대 ${MAX_SEQUENCE_STEPS}개까지 넣을 수 있어요.</p></div>` +
      `<button type="button" class="btn btn--icon sequence-editor__x" aria-label="수업 리듬 편집 닫기">${icon("close")}</button>` +
      `</header>` +
      `<div class="sequence-editor__body">` +
      `<div class="seq-field">` +
      `<label class="seq-field__label" for="seq-name">수업 리듬 이름</label>` +
      `<input class="seq-input" id="seq-name" type="text" maxlength="${MAX_SEQUENCE_LABEL}" autocomplete="off" aria-describedby="seq-name-help seq-name-error" />` +
      `<div class="seq-field__meta"><span class="seq-help" id="seq-name-help">예: 모둠 → 발표 → 정리</span><span class="char-count" id="seq-name-count">0/${MAX_SEQUENCE_LABEL}</span></div>` +
      `<p class="field-error" id="seq-name-error" role="alert" hidden></p>` +
      `</div>` +
      `<section class="seq-section" aria-labelledby="seq-steps-title">` +
      `<div class="seq-section__head"><h3 id="seq-steps-title">단계</h3><span class="seq-help" id="seq-steps-count"></span></div>` +
      `<ol class="seq-steps" id="seq-steps"></ol>` +
      `<p class="seq-empty" id="seq-empty">아직 단계가 없어요. 아래에서 첫 단계를 추가해 주세요.</p>` +
      `</section>` +
      `<section class="seq-section seq-add" aria-labelledby="seq-add-title">` +
      `<h3 id="seq-add-title">단계 추가</h3>` +
      `<div class="seq-add__row">` +
      `<div class="seq-field seq-field--inline"><label class="seq-field__label" for="seq-add-preset">프리셋</label>` +
      `<span class="select-wrap"><select id="seq-add-preset">${BUILT_IN_PRESETS.map(
        (preset) =>
          `<option value="${preset.id}">${escapeHtml(preset.label)}</option>`,
      ).join("")}<option value="custom">직접 입력</option></select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `<div class="seq-field seq-field--inline seq-add__repeat"><label class="seq-field__label" for="seq-add-repeat">반복 (회)</label>` +
      `<input class="seq-input seq-input--number" id="seq-add-repeat" type="number" inputmode="numeric" min="1" max="${MAX_SEQUENCE_REPEAT}" step="1" value="1" />` +
      `</div>` +
      `<button type="button" class="btn btn--outline btn--small seq-add__button" id="seq-add-step">${icon("plus")}<span>단계 추가</span></button>` +
      `</div>` +
      `<div class="seq-add__custom" id="seq-add-custom" hidden>` +
      `<div class="seq-field"><label class="seq-field__label" for="seq-add-label">단계 이름</label>` +
      `<input class="seq-input" id="seq-add-label" type="text" maxlength="${MAX_STEP_LABEL}" autocomplete="off" placeholder="예: 답안 확인" /></div>` +
      `<div class="seq-add__custom-row">` +
      `<div class="seq-field"><label class="seq-field__label" for="seq-add-minutes">시간 (분)</label>` +
      `<input class="seq-input seq-input--number" id="seq-add-minutes" type="number" inputmode="numeric" min="1" max="180" step="1" autocomplete="off" value="3" /></div>` +
      `<div class="seq-field"><label class="seq-field__label" for="seq-add-kind">종류</label>` +
      `<span class="select-wrap"><select id="seq-add-kind"><option value="focus">집중</option><option value="break">휴식</option></select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `</div></div>` +
      `<p class="field-error" id="seq-add-error" role="alert" hidden></p>` +
      `</section>` +
      `<p class="field-error seq-form-error" id="seq-form-error" role="alert" hidden></p>` +
      `</div>` +
      `<div class="modal__actions sequence-editor__actions">` +
      `<button type="button" class="btn btn--outline sequence-editor__cancel" id="seq-cancel">취소</button>` +
      `<button type="button" class="btn btn--primary sequence-editor__save" id="seq-save">저장</button>` +
      `</div></div>`;
    document.body.append(dialog);

    this.element = dialog;
    this.nameInput = dialog.querySelector("#seq-name") as HTMLInputElement;
    this.nameError = dialog.querySelector("#seq-name-error") as HTMLElement;
    this.formError = dialog.querySelector("#seq-form-error") as HTMLElement;
    this.stepsList = dialog.querySelector("#seq-steps") as HTMLElement;
    this.stepsCount = dialog.querySelector("#seq-steps-count") as HTMLElement;
    this.addPresetSelect = dialog.querySelector("#seq-add-preset") as HTMLSelectElement;
    this.addRepeatInput = dialog.querySelector("#seq-add-repeat") as HTMLInputElement;
    this.addCustomBox = dialog.querySelector("#seq-add-custom") as HTMLElement;
    this.addLabelInput = dialog.querySelector("#seq-add-label") as HTMLInputElement;
    this.addMinutesInput = dialog.querySelector("#seq-add-minutes") as HTMLInputElement;
    this.addKindSelect = dialog.querySelector("#seq-add-kind") as HTMLSelectElement;
    this.addError = dialog.querySelector("#seq-add-error") as HTMLElement;
    this.addButton = dialog.querySelector("#seq-add-step") as HTMLButtonElement;
    this.saveButton = dialog.querySelector("#seq-save") as HTMLButtonElement;

    this.bind();
  }

  private bind(): void {
    const dialog = this.element;
    const close = (result: SequenceTemplate | null): void => {
      if (!dialog.open) return;
      this.result = result;
      dialog.close(result ? "save" : "cancel");
    };

    (dialog.querySelector(".sequence-editor__x") as HTMLButtonElement).addEventListener(
      "click",
      () => close(null),
    );
    (dialog.querySelector("#seq-cancel") as HTMLButtonElement).addEventListener(
      "click",
      () => close(null),
    );
    this.saveButton.addEventListener("click", () => {
      const template = this.validateAndBuild();
      if (template) close(template);
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      close(null);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close(null);
    });
    dialog.addEventListener("close", () => this.handleClosed());

    this.nameInput.addEventListener("input", () => {
      this.updateNameMeta();
      this.clearError(this.nameError);
      this.nameInput.removeAttribute("aria-invalid");
      this.clearError(this.formError);
    });

    this.addPresetSelect.addEventListener("change", () => {
      this.syncAddCustomVisibility();
      this.clearError(this.addError);
    });

    this.addButton.addEventListener("click", () => this.addStep());
    for (const input of [this.addLabelInput, this.addMinutesInput, this.addRepeatInput]) {
      input.addEventListener("input", () => {
        this.clearError(this.addError);
        input.removeAttribute("aria-invalid");
      });
    }

    this.stepsList.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      const button = target?.closest<HTMLButtonElement>("[data-step-action]");
      if (!button) return;
      const row = button.closest<HTMLElement>("[data-step-index]");
      const index = Number(row?.dataset.stepIndex);
      if (!Number.isInteger(index) || index < 0) return;
      const action = button.dataset.stepAction;
      if (action === "up") this.moveStep(index, -1);
      else if (action === "down") this.moveStep(index, 1);
      else if (action === "remove") this.removeStep(index);
    });

    // Pointer drag-and-drop reordering (the up/down buttons stay for
    // keyboard and touch users).
    this.stepsList.addEventListener("dragstart", (event) => {
      const target = event.target as Element | null;
      const li = target?.closest<HTMLElement>("[data-step-index]");
      if (!li || this.steps.length < 2) {
        event.preventDefault();
        return;
      }
      const index = Number(li.dataset.stepIndex);
      if (!Number.isInteger(index) || index < 0) return;
      this.dragIndex = index;
      li.classList.add("is-dragging");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        try {
          event.dataTransfer.setData("text/plain", String(index));
        } catch {
          // Some engines restrict setData during synthetic events.
        }
      }
    });
    this.stepsList.addEventListener("dragover", (event) => {
      if (this.dragIndex == null) return;
      const target = event.target as Element | null;
      const li = target?.closest<HTMLElement>("[data-step-index]");
      if (!li) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      this.stepsList
        .querySelectorAll<HTMLElement>(".is-drag-over")
        .forEach((element) => element.classList.remove("is-drag-over"));
      li.classList.add("is-drag-over");
    });
    this.stepsList.addEventListener("drop", (event) => {
      if (this.dragIndex == null) return;
      const target = event.target as Element | null;
      const li = target?.closest<HTMLElement>("[data-step-index]");
      if (!li) return;
      event.preventDefault();
      const from = this.dragIndex;
      const to = Number(li.dataset.stepIndex);
      this.clearDragState();
      const next = moveStepTo(this.steps, from, to);
      if (!next) return;
      this.steps = next;
      this.renderSteps(to, "remove");
    });
    this.stepsList.addEventListener("dragend", () => this.clearDragState());
  }

  private clearDragState(): void {
    this.dragIndex = null;
    this.stepsList
      .querySelectorAll<HTMLElement>(".is-dragging, .is-drag-over")
      .forEach((element) => {
        element.classList.remove("is-dragging");
        element.classList.remove("is-drag-over");
      });
  }

  open(
    request: SequenceEditorRequest,
    opener?: HTMLElement | null,
  ): Promise<SequenceTemplate | null> {
    if (this.element.open || this.resolver) return Promise.resolve(null);

    const source = request.template;
    this.editingId =
      request.mode === "edit" && source ? source.id : createSequenceId("seq");

    let label = "";
    this.steps = [];
    if (source) {
      label =
        request.mode === "duplicate"
          ? `${source.label} 복사본`.slice(0, MAX_SEQUENCE_LABEL)
          : source.label;
      this.steps = source.steps.map((step) => {
        const copy = sanitizeSequenceStep({ ...step, id: createSequenceId("step") });
        return copy as SequenceStep;
      });
      if (request.mode === "edit") {
        this.editingId = source.id;
        this.steps = source.steps.map((step) => ({ ...step }));
      }
    }

    const title = this.element.querySelector("#sequence-editor-title") as HTMLElement;
    title.textContent =
      request.mode === "edit"
        ? "수업 리듬 편집"
        : request.mode === "duplicate"
          ? "수업 리듬 복제"
          : "수업 리듬 만들기";

    this.nameInput.value = label;
    this.nameError.hidden = true;
    this.nameError.textContent = "";
    this.nameInput.removeAttribute("aria-invalid");
    this.clearError(this.formError);
    this.clearError(this.addError);
    this.addPresetSelect.value = BUILT_IN_PRESETS[0]?.id ?? "presentation3";
    this.addLabelInput.value = "";
    this.addMinutesInput.value = "3";
    this.addRepeatInput.value = "1";
    this.addKindSelect.value = "focus";
    this.syncAddCustomVisibility();
    this.updateNameMeta();
    this.renderSteps();

    return new Promise<SequenceTemplate | null>((resolve) => {
      this.resolver = resolve;
      this.result = null;
      const candidate =
        opener ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      // Safari/WebKit does not focus buttons on click; callers pass the
      // trigger so cancel always returns focus to the right control.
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

  private syncAddCustomVisibility(): void {
    this.addCustomBox.hidden = this.addPresetSelect.value !== "custom";
  }

  private updateNameMeta(): void {
    const count = this.element.querySelector("#seq-name-count") as HTMLElement;
    count.textContent = `${this.nameInput.value.length}/${MAX_SEQUENCE_LABEL}`;
  }

  private clearError(element: HTMLElement): void {
    element.hidden = true;
    element.textContent = "";
  }

  private showError(element: HTMLElement, message: string): void {
    element.textContent = message;
    element.hidden = false;
  }

  private renderSteps(focusIndex?: number, preferredAction?: "up" | "down" | "remove"): void {
    this.stepsCount.textContent = `${this.steps.length}/${MAX_SEQUENCE_STEPS}단계`;
    const empty = this.element.querySelector("#seq-empty") as HTMLElement | null;
    if (empty) empty.hidden = this.steps.length > 0;

    this.stepsList.innerHTML = this.steps
      .map((step, index) => {
        const kindLabel = step.kind === "break" ? "휴식" : "집중";
        const sourceLabel = step.presetId === "custom" ? "직접 입력" : "기본 프리셋";
        const repeat = stepRepeat(step);
        const repeatLabel = repeat > 1 ? ` · ${repeat}번 반복` : "";
        return (
          `<li class="seq-step" data-step-index="${index}" data-step-id="${escapeHtml(step.id)}" draggable="${this.steps.length > 1 ? "true" : "false"}">` +
          `<span class="seq-step__handle" aria-hidden="true">${icon("grip")}</span>` +
          `<span class="seq-step__num" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>` +
          `<span class="seq-step__copy"><strong class="seq-step__label">${escapeHtml(step.label)}</strong>` +
          `<span class="seq-step__meta">${step.minutes}분 · ${kindLabel} · ${sourceLabel}${repeatLabel}</span></span>` +
          `<span class="seq-step__actions">` +
          `<button type="button" class="btn btn--icon btn--small" data-step-action="up" aria-label="${escapeHtml(step.label)} 위로 이동"${index === 0 ? " hidden" : ""}>${icon("arrowUp")}</button>` +
          `<button type="button" class="btn btn--icon btn--small" data-step-action="down" aria-label="${escapeHtml(step.label)} 아래로 이동"${index === this.steps.length - 1 ? " hidden" : ""}>${icon("arrowDown")}</button>` +
          `<button type="button" class="btn btn--icon btn--small" data-step-action="remove" aria-label="${escapeHtml(step.label)} 삭제">${icon("trash")}</button>` +
          `</span></li>`
        );
      })
      .join("");

    if (focusIndex != null) {
      const row = this.stepsList.querySelector<HTMLElement>(
        `[data-step-index="${focusIndex}"]`,
      );
      const actions = preferredAction
        ? [preferredAction, preferredAction === "up" ? "down" : "up", "remove"]
        : ["remove", "up", "down"];
      for (const action of actions) {
        const button = row?.querySelector<HTMLButtonElement>(
          `[data-step-action="${action}"]:not([hidden])`,
        );
        if (button) {
          button.focus();
          return;
        }
      }
      this.addButton.focus();
    }
  }

  private addStep(): void {
    this.clearError(this.addError);
    this.addLabelInput.removeAttribute("aria-invalid");
    this.addMinutesInput.removeAttribute("aria-invalid");

    if (this.steps.length >= MAX_SEQUENCE_STEPS) {
      this.showError(
        this.addError,
        `수업 리듬은 최대 ${MAX_SEQUENCE_STEPS}단계까지 만들 수 있어요.`,
      );
      return;
    }

    const rawRepeat = this.addRepeatInput.value.trim();
    const repeat = Number(rawRepeat);
    if (
      rawRepeat === "" ||
      !Number.isInteger(repeat) ||
      repeat < 1 ||
      repeat > MAX_SEQUENCE_REPEAT
    ) {
      this.addRepeatInput.setAttribute("aria-invalid", "true");
      this.showError(
        this.addError,
        `반복은 1~${MAX_SEQUENCE_REPEAT} 사이의 정수로 입력해 주세요.`,
      );
      this.addRepeatInput.focus();
      return;
    }
    this.addRepeatInput.removeAttribute("aria-invalid");

    const presetValue = this.addPresetSelect.value;
    let step: SequenceStep | null = null;

    if (isBuiltInPresetId(presetValue)) {
      step = createBuiltInSequenceStep(presetValue, repeat);
    } else {
      const label = this.addLabelInput.value.trim();
      const minutes = Number(this.addMinutesInput.value.trim());
      const kind: TimerKind = this.addKindSelect.value === "break" ? "break" : "focus";

      if (label.length < 1 || label.length > MAX_STEP_LABEL) {
        this.addLabelInput.setAttribute("aria-invalid", "true");
        this.showError(
          this.addError,
          `단계 이름은 1~${MAX_STEP_LABEL}자로 입력해 주세요.`,
        );
        this.addLabelInput.focus();
        return;
      }
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) {
        this.addMinutesInput.setAttribute("aria-invalid", "true");
        this.showError(this.addError, "시간은 1~180 사이의 정수로 입력해 주세요.");
        this.addMinutesInput.focus();
        return;
      }
      step = createCustomSequenceStep({ label, minutes, kind }, repeat);
      if (!step) {
        this.showError(this.addError, "단계를 추가하지 못했어요. 입력값을 확인해 주세요.");
        return;
      }
    }

    this.steps.push(step);
    this.renderSteps(this.steps.length - 1, "remove");
    this.addLabelInput.value = "";
    this.addMinutesInput.value = "3";
    this.addRepeatInput.value = "1";
    this.addKindSelect.value = "focus";
    this.clearError(this.formError);
  }

  private moveStep(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= this.steps.length) return;
    const [moved] = this.steps.splice(index, 1);
    if (!moved) return;
    this.steps.splice(target, 0, moved);
    this.renderSteps(target, delta === -1 ? "up" : "down");
  }

  private removeStep(index: number): void {
    this.steps.splice(index, 1);
    const nextIndex = Math.min(index, this.steps.length - 1);
    this.renderSteps(nextIndex >= 0 ? nextIndex : undefined, "remove");
  }

  private validateAndBuild(): SequenceTemplate | null {
    this.clearError(this.nameError);
    this.clearError(this.formError);
    const label = this.nameInput.value.trim();
    if (label.length < 1 || label.length > MAX_SEQUENCE_LABEL) {
      this.nameInput.setAttribute("aria-invalid", "true");
      this.showError(
        this.nameError,
        `수업 리듬 이름은 1~${MAX_SEQUENCE_LABEL}자로 입력해 주세요.`,
      );
      this.nameInput.focus();
      return null;
    }
    if (this.steps.length < 1) {
      this.showError(this.formError, "단계를 하나 이상 추가해 주세요.");
      this.addPresetSelect.focus();
      return null;
    }
    if (this.steps.length > MAX_SEQUENCE_STEPS) {
      this.showError(
        this.formError,
        `수업 리듬은 최대 ${MAX_SEQUENCE_STEPS}단계까지 만들 수 있어요.`,
      );
      return null;
    }

    const draft: SequenceTemplate = {
      id: this.editingId,
      label,
      builtIn: false,
      steps: this.steps.map((step) => ({ ...step })),
    };
    const sanitized = sanitizeUserSequenceTemplate(draft);
    if (!sanitized) {
      this.showError(this.formError, "수업 리듬을 저장하지 못했어요. 입력값을 확인해 주세요.");
      return null;
    }
    return sanitized;
  }
}
