import updateLogRaw from "../../docs/UPDATELOG.md?raw";
import { escapeHtml } from "./html";
import { icon } from "./icons";

export interface UpdateLogItem {
  text: string;
  subitems: string[];
}

export interface UpdateLogDay {
  date: string;
  items: UpdateLogItem[];
}

/**
 * Minimal parser for docs/UPDATELOG.md: `## YYYY-MM-DD` headings, top-level
 * bullets, and indented sub-bullets. Markdown links are rendered as plain text.
 */
export function parseUpdateLog(markdown: string): UpdateLogDay[] {
  const days: UpdateLogDay[] = [];
  let day: UpdateLogDay | null = null;
  let currentItem: UpdateLogItem | null = null;

  for (const rawLine of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    const heading = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (heading) {
      day = { date: heading[1] as string, items: [] };
      days.push(day);
      currentItem = null;
      continue;
    }
    if (!day) continue;

    const top = /^-\s+(.*\S)\s*$/.exec(line);
    if (top) {
      currentItem = { text: top[1] as string, subitems: [] };
      day.items.push(currentItem);
      continue;
    }

    const sub = /^\s+-\s+(.*\S)\s*$/.exec(line);
    if (sub && currentItem) {
      currentItem.subitems.push(sub[1] as string);
    }
  }

  return days.filter((entry) => entry.items.length > 0);
}

function formatKoreanDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  return `${match[1]}년 ${Number(match[2])}월 ${Number(match[3])}일`;
}

function renderUpdateLog(days: readonly UpdateLogDay[]): string {
  // The file is newest-first; the dialog reads chronologically from the
  // first day the app was made to today.
  const chronological = [...days].reverse();
  if (chronological.length === 0) {
    return `<p class="update-dialog__empty">아직 기록이 없습니다.</p>`;
  }

  return (
    `<ol class="log-days">` +
    chronological
      .map((day) => {
        const items = day.items
          .map((item) => {
            const subs =
              item.subitems.length > 0
                ? `<ul class="log-subitems">${item.subitems
                    .map((sub) => `<li>${escapeHtml(sub)}</li>`)
                    .join("")}</ul>`
                : "";
            return `<li class="log-item"><p>${escapeHtml(item.text)}</p>${subs}</li>`;
          })
          .join("");
        return (
          `<li class="log-day">` +
          `<div class="log-day__head"><span class="log-day__marker" aria-hidden="true"></span>` +
          `<h3><time datetime="${escapeHtml(day.date)}">${escapeHtml(formatKoreanDate(day.date))}</time></h3></div>` +
          `<ul class="log-items">${items}</ul>` +
          `</li>`
        );
      })
      .join("") +
    `</ol>`
  );
}

/** Modal listing docs/UPDATELOG.md, opened from the home screen. */
export class UpdateHistoryDialog {
  readonly element: HTMLDialogElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly okButton: HTMLButtonElement;
  private previousFocus: HTMLElement | null = null;

  constructor(markdown: string = updateLogRaw) {
    const days = parseUpdateLog(markdown);
    const dialog = document.createElement("dialog");
    dialog.className = "modal update-dialog";
    dialog.setAttribute("aria-labelledby", "update-dialog-title");
    dialog.setAttribute("aria-describedby", "update-dialog-desc");
    dialog.innerHTML =
      `<div class="modal__panel update-dialog__panel">` +
      `<header class="update-dialog__head">` +
      `<div><p class="update-dialog__kicker">말하는 교실 타이머</p>` +
      `<h2 class="modal__title" id="update-dialog-title">업데이트 내역</h2>` +
      `<p class="modal__message" id="update-dialog-desc">처음 만든 날부터 지금까지의 기록입니다.</p></div>` +
      `<button type="button" class="btn btn--icon update-dialog__x" aria-label="업데이트 내역 닫기">${icon("close")}</button>` +
      `</header>` +
      `<div class="update-dialog__body" tabindex="0" role="region" aria-label="날짜별 업데이트 기록">` +
      renderUpdateLog(days) +
      `</div>` +
      `<div class="modal__actions update-dialog__actions">` +
      `<button type="button" class="btn btn--primary update-dialog__ok">닫기</button>` +
      `</div></div>`;
    document.body.append(dialog);

    this.element = dialog;
    this.closeButton = dialog.querySelector(".update-dialog__x") as HTMLButtonElement;
    this.okButton = dialog.querySelector(".update-dialog__ok") as HTMLButtonElement;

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
