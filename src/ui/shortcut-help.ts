import { icon } from "./icons";

interface ShortcutRow {
  keys: string[];
  label: string;
}

const SHORTCUTS: readonly ShortcutRow[] = [
  { keys: ["Space"], label: "홈에서 빠른 시작 · 타이머 일시정지/계속 · 종료 후 다시 하기·다음 단계 시작" },
  { keys: ["T"], label: "남은 시간 듣기 (타이머 화면)" },
  { keys: ["R"], label: "그만두기 확인 (타이머) · 홈으로 (종료 후)" },
  { keys: ["+", "="], label: "1분 연장 (타이머)" },
  { keys: ["-"], label: "1분 줄이기 (타이머)" },
  { keys: ["]"], label: "다음 단계 건너뛰기 (수업 리듬)" },
  { keys: ["["], label: "이전 단계로 돌아가기 (수업 리듬)" },
  { keys: ["N"], label: "다음 프리셋으로 포커스 이동 (홈)" },
  { keys: ["F"], label: "전체 화면 켜기/끄기" },
  { keys: ["M"], label: "음소거 켜기/끄기 (시험 모드에서는 안내만 표시)" },
  { keys: ["?"], label: "이 단축키 도움말 열기" },
  { keys: ["Esc"], label: "열린 대화상자 닫기" },
];

function tableMarkup(): string {
  return SHORTCUTS.map(
    (row) =>
      `<div class="shortcut-row" role="listitem">` +
      `<span class="shortcut-row__keys">${row.keys
        .map((key) => `<kbd>${key}</kbd>`)
        .join(" ")}</span>` +
      `<span class="shortcut-row__label">${row.label}</span>` +
      `</div>`,
  ).join("");
}

/** Native modal dialog listing every keyboard shortcut. */
export class ShortcutHelpDialog {
  readonly element: HTMLDialogElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly okButton: HTMLButtonElement;
  private previousFocus: HTMLElement | null = null;

  constructor() {
    const dialog = document.createElement("dialog");
    dialog.className = "modal shortcut-dialog";
    dialog.setAttribute("aria-labelledby", "shortcut-dialog-title");
    dialog.setAttribute("aria-describedby", "shortcut-dialog-desc");
    dialog.innerHTML =
      `<div class="modal__panel shortcut-dialog__panel">` +
      `<header class="shortcut-dialog__head">` +
      `<div><h2 class="modal__title" id="shortcut-dialog-title">키보드 단축키</h2>` +
      `<p class="modal__message" id="shortcut-dialog-desc">입력칸에 포커스가 있거나 대화상자가 열려 있으면 단축키는 동작하지 않아요.</p></div>` +
      `<button type="button" class="btn btn--icon shortcut-dialog__x" aria-label="키보드 단축키 닫기">${icon("close")}</button>` +
      `</header>` +
      `<div class="shortcut-dialog__body" role="list" aria-label="단축키 목록" tabindex="0">${tableMarkup()}</div>` +
      `<div class="modal__actions shortcut-dialog__actions">` +
      `<button type="button" class="btn btn--primary shortcut-dialog__ok">닫기</button>` +
      `</div></div>`;
    document.body.append(dialog);

    this.element = dialog;
    this.closeButton = dialog.querySelector(".shortcut-dialog__x") as HTMLButtonElement;
    this.okButton = dialog.querySelector(".shortcut-dialog__ok") as HTMLButtonElement;

    const close = (): void => {
      if (dialog.open) dialog.close("close");
    };
    this.closeButton.addEventListener("click", close);
    this.okButton.addEventListener("click", close);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close();
    });
    dialog.addEventListener("close", () => {
      const previous = this.previousFocus;
      this.previousFocus = null;
      if (previous && previous.isConnected) {
        try {
          previous.focus({ preventScroll: true });
        } catch {
          // Best-effort focus restoration.
        }
      }
    });
  }

  open(opener?: HTMLElement | null): void {
    if (this.element.open) return;
    const candidate =
      opener ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    this.previousFocus =
      candidate && candidate !== document.body ? candidate : null;
    this.element.showModal();
    this.closeButton.focus();
  }
}
