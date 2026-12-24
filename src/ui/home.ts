import type { TalkingTimerApp } from "../app/store";
import {
  BUILT_IN_PRESETS,
  CUSTOM_PRESET_PURPOSE,
  isBuiltInPresetId,
  isPresetId,
} from "../domain/presets";
import {
  BUILT_IN_SEQUENCES,
  MAX_USER_SEQUENCES,
  sequenceStepsSummary,
  sequenceTotalMinutes,
  findBuiltInSequence,
} from "../domain/sequences";
import { formatRemaining, MINUTE_MS } from "../domain/timer";
import type {
  FocusSound,
  RecentPreset,
  SequenceTemplate,
  TimerPreset,
  UserPreset,
} from "../domain/types";
import {
  RECENT_DISPLAY_LIMIT,
  recentLabel,
  recentTimerLabel,
} from "../storage/local";
import type { ConfirmDialog } from "./confirm-dialog";
import { escapeHtml } from "./html";
import { icon } from "./icons";
import { brandMarkup, voiceNoticeMarkup } from "./partials";
import type { SequenceEditorDialog } from "./sequence-editor";

const FOCUS_SOUND_LABELS: Record<FocusSound, string> = {
  none: "무음",
  white: "화이트",
  pink: "핑크",
  brown: "브라운",
  rain: "빗소리",
};

export interface HomeViewOptions {
  openUpdateLog: (opener?: HTMLElement) => void;
  openShortcutHelp: (opener?: HTMLElement) => void;
  sequenceEditor: SequenceEditorDialog;
  confirmDialog: ConfirmDialog;
}

type BoardMode = "timer" | "sequences";

function presetTileMarkup(preset: TimerPreset, index: number): string {
  const clock = formatRemaining(preset.minutes * MINUTE_MS);
  return (
    `<button type="button" class="preset-tile" data-preset-tile="${preset.id}" data-preset-id="${preset.id}">` +
    `<span class="tile-top"><span class="tile-index">${String(index + 1).padStart(2, "0")}</span>` +
    `<span class="tile-purpose">${escapeHtml(preset.purpose ?? "")}</span></span>` +
    `<span class="tile-time">${clock}</span>` +
    `<span class="tile-bottom"><span class="tile-label">${escapeHtml(preset.label)}</span>` +
    `<span class="tile-arrow" aria-hidden="true">${icon("arrowRight")}</span></span>` +
    `<span class="sr-only">시작</span>` +
    `</button>`
  );
}

function userPresetTileMarkup(preset: UserPreset, index: number): string {
  const clock = formatRemaining(preset.minutes * MINUTE_MS);
  const kindLabel = preset.kind === "break" ? "휴식" : "집중";
  return (
    `<button type="button" class="preset-tile preset-tile--user" data-preset-tile="${escapeHtml(preset.id)}" data-user-preset-id="${escapeHtml(preset.id)}">` +
    `<span class="tile-top"><span class="tile-index">${String(index + 1).padStart(2, "0")}</span>` +
    `<span class="tile-purpose">내 프리셋 · ${kindLabel}</span></span>` +
    `<span class="tile-time">${clock}</span>` +
    `<span class="tile-bottom"><span class="tile-label">${escapeHtml(preset.label)}</span>` +
    `<span class="tile-arrow" aria-hidden="true">${icon("arrowRight")}</span></span>` +
    `<span class="sr-only">시작</span>` +
    `</button>`
  );
}

function customTileMarkup(index: number, minutes: number): string {
  return (
    `<form class="preset-tile preset-tile--custom" id="custom-form" novalidate>` +
    `<div class="tile-top"><span class="tile-index">${String(index + 1).padStart(2, "0")}</span><span class="tile-purpose">${CUSTOM_PRESET_PURPOSE}</span></div>` +
    `<label class="custom-label" for="custom-minutes">사용자 지정 시간 <span class="custom-range" id="custom-range">1~180분</span></label>` +
    `<div class="custom-row">` +
    `<span class="custom-field"><input id="custom-minutes" name="custom-minutes" type="number" inputmode="numeric" min="1" max="180" step="1" autocomplete="off" value="${minutes}" aria-describedby="custom-range custom-error" /><span class="custom-unit" aria-hidden="true">분</span></span>` +
    `<button type="submit" class="custom-submit">${icon("play")}<span>시작</span></button>` +
    `</div>` +
    `<p class="field-error" id="custom-error" role="alert" hidden></p>` +
    `</form>`
  );
}

export class HomeView {
  private readonly abort = new AbortController();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly recentEl: HTMLElement;
  private readonly voiceStateEl: HTMLElement;
  private readonly focusStateEl: HTMLElement;
  private readonly spaceHintEl: HTMLElement;
  private readonly presetGrid: HTMLElement;
  private customInput: HTMLInputElement | null = null;
  private customError: HTMLElement | null = null;
  private readonly timerPanel: HTMLElement;
  private readonly sequencesPanel: HTMLElement;
  private readonly boardTitleEl: HTMLElement;
  private readonly boardSubTimerEl: HTMLElement;
  private readonly boardSubSequencesEl: HTMLElement;
  private readonly modeTimerButton: HTMLButtonElement;
  private readonly modeSequencesButton: HTMLButtonElement;

  private sequencesSignature = "";
  private sequencesRendered = false;
  private presetsSignature = "";
  private recentSignature = "";

  constructor(
    private readonly app: TalkingTimerApp,
    private readonly container: HTMLElement,
    private readonly options: HomeViewOptions,
  ) {
    this.container.innerHTML = this.template();

    this.recentEl = this.query("#recent-list");
    this.voiceStateEl = this.query("#home-voice-state");
    this.focusStateEl = this.query("#home-focus-state");
    this.spaceHintEl = this.query("#home-space-hint");
    this.presetGrid = this.query("#preset-grid");
    this.timerPanel = this.query("#timer-panel");
    this.sequencesPanel = this.query("#sequences-panel");
    this.boardTitleEl = this.query("#presets-title");
    this.boardSubTimerEl = this.query("#board-sub-timer");
    this.boardSubSequencesEl = this.query("#board-sub-sequences");
    this.modeTimerButton = this.query<HTMLButtonElement>("#board-mode-timer");
    this.modeSequencesButton = this.query<HTMLButtonElement>("#board-mode-sequences");

    this.renderPresets();
    this.renderRecent();
    this.renderSequencesPanel();
    this.setBoardMode("timer");
    this.syncStatus();
    this.bind();

    this.unsubscribers.push(
      this.app.on("state", () => {
        this.syncStatus();
        this.syncSequencesPanel();
        this.syncPresets();
        this.syncRecent();
      }),
      this.app.on("voice", () => this.syncStatus()),
    );
  }

  destroy(): void {
    this.abort.abort();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;
  }

  /** Used by main.ts for PWA shortcut query parameters. */
  publicShowSequences(): void {
    this.setBoardMode("sequences");
  }

  /** Used by `?preset=group5` PWA shortcuts; never auto-starts a timer. */
  publicFocusPreset(presetId: string): boolean {
    if (!isBuiltInPresetId(presetId)) return false;
    this.setBoardMode("timer");
    const tile = this.container.querySelector<HTMLButtonElement>(
      `[data-preset-tile="${presetId}"]`,
    );
    if (!tile) return false;
    tile.focus();
    tile.scrollIntoView({ block: "nearest" });
    return true;
  }

  private query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.container.querySelector<T>(selector);
    if (!element) throw new Error(`Home view is missing ${selector}`);
    return element;
  }

  private template(): string {
    const quickLabel = this.quickStartLabel();

    return (
      `<div class="page page--home">` +
      `<header class="topbar topbar--home">` +
      `<div class="brand">${brandMarkup()}<span class="brand-name">말하는 교실 타이머</span></div>` +
      `<div class="topbar__actions">` +
      `<button type="button" class="btn btn--top" id="home-settings-btn">${icon("settings")}<span class="btn__label">설정</span></button>` +
      `</div>` +
      `</header>` +
      voiceNoticeMarkup() +
      `<main class="home-main" id="main-content" tabindex="-1">` +
      `<section class="home-hero" aria-labelledby="home-title">` +
      `<div class="home-hero__top">` +
      `<p class="hero-kicker"><span class="hero-kicker__square" aria-hidden="true"></span>수업 진행 타이머</p>` +
      `<h1 class="hero-title" id="home-title"><span>말하는</span> <span>교실</span> <span class="hero-title__accent">타이머</span></h1>` +
      `<p class="hero-lede">프리셋을 누르면 한국어 음성과 큰 숫자로 남은 시간을 알려드려요. 소리를 꺼도 화면만으로 충분합니다.</p>` +
      `</div>` +
      `<div class="home-hero__bottom">` +
      `<section class="recent-block" aria-labelledby="recent-title">` +
      `<h2 class="hero-label" id="recent-title">최근 사용</h2>` +
      `<div id="recent-list"></div>` +
      `</section>` +
      `<dl class="hero-status">` +
      `<div class="hero-status__row"><dt>${icon("volume")}<span>음성</span></dt><dd id="home-voice-state"></dd></div>` +
      `<div class="hero-status__row"><dt>${icon("waves")}<span>집중 소리</span></dt><dd id="home-focus-state"></dd></div>` +
      `</dl>` +
      `<div class="hero-footer">` +
      `<button type="button" class="link-button" id="open-update-log-btn">${icon("history")}<span>업데이트 내역</span>${icon("arrowRight", "icon--small")}</button>` +
      `<span class="hero-shortcut"><kbd>Space</kbd><span id="home-space-hint">${escapeHtml(quickLabel)} 시작</span></span>` +
      `<button type="button" class="hero-shortcut hero-shortcut--button" id="open-shortcuts-btn"><kbd>?</kbd><span>키보드 단축키</span></button>` +
      `</div>` +
      `</div>` +
      `</section>` +
      `<section class="home-board" aria-labelledby="presets-title">` +
      `<div class="board-head">` +
      `<div class="board-head__copy">` +
      `<h2 class="board-title" id="presets-title">수업 프리셋</h2>` +
      `<p class="board-sub" id="board-sub-timer">버튼을 누르면 바로 시작합니다. <span class="board-key"><kbd>N</kbd> 다음 프리셋</span></p>` +
      `<p class="board-sub" id="board-sub-sequences" hidden>여러 단계를 이어서 자동으로 진행합니다. <span class="board-key">3초 뒤 다음 단계</span></p>` +
      `</div>` +
      `<div class="board-modes" role="group" aria-label="시작 방식 선택">` +
      `<button type="button" class="board-mode" id="board-mode-timer" aria-pressed="true">타이머</button>` +
      `<button type="button" class="board-mode" id="board-mode-sequences" aria-pressed="false">수업 리듬</button>` +
      `</div>` +
      `</div>` +
      `<div id="timer-panel">` +
      `<div class="preset-grid" id="preset-grid"></div>` +
      `</div>` +
      `<div id="sequences-panel" hidden></div>` +
      `</section>` +
      `</main>` +
      `</div>`
    );
  }

  private bind(): void {
    const signal = this.abort.signal;

    this.query("#home-settings-btn").addEventListener(
      "click",
      () => this.app.openSettings(),
      { signal },
    );
    this.query("#open-update-log-btn").addEventListener(
      "click",
      (event) =>
        this.options.openUpdateLog(event.currentTarget as HTMLElement),
      { signal },
    );
    this.query("#open-shortcuts-btn").addEventListener(
      "click",
      (event) =>
        this.options.openShortcutHelp(event.currentTarget as HTMLElement),
      { signal },
    );

    this.modeTimerButton.addEventListener(
      "click",
      () => this.setBoardMode("timer"),
      { signal },
    );
    this.modeSequencesButton.addEventListener(
      "click",
      () => this.setBoardMode("sequences"),
      { signal },
    );

    this.query("#timer-panel").addEventListener(
      "click",
      (event) => {
        const target = event.target as Element | null;
        const userButton = target?.closest<HTMLButtonElement>("[data-user-preset-id]");
        if (userButton) {
          const userId = userButton.dataset.userPresetId;
          if (userId) this.app.startUserPreset(userId);
          return;
        }
        const button = target?.closest<HTMLButtonElement>("[data-preset-id]");
        if (!button) return;
        const id = button.dataset.presetId;
        if (isBuiltInPresetId(id)) this.app.startBuiltin(id);
      },
      { signal },
    );

    this.recentEl.addEventListener(
      "click",
      (event) => {
        const target = event.target as Element | null;
        const button = target?.closest<HTMLButtonElement>("[data-recent-preset]");
        if (!button) return;
        const presetId = button.dataset.recentPreset;
        const minutes = Number(button.dataset.recentMinutes);
        if (!isPresetId(presetId)) return;
        const userPresetId = button.dataset.recentUser || undefined;
        const label = button.dataset.recentLabel || undefined;
        const entry: RecentPreset = {
          presetId,
          minutes,
          usedAt: Date.now(),
          ...(userPresetId ? { userPresetId } : {}),
          ...(label ? { label } : {}),
        };
        this.app.startRecent(entry);
      },
      { signal },
    );

    this.sequencesPanel.addEventListener(
      "click",
      (event) => {
        const target = event.target as Element | null;
        const button = target?.closest<HTMLButtonElement>("[data-seq-start], [data-seq-edit], [data-seq-duplicate], [data-seq-delete]");
        if (!button) return;

        if (button.dataset.seqStart) {
          this.app.startSequence(button.dataset.seqStart);
          return;
        }
        if (button.dataset.seqDuplicate) {
          const template = findBuiltInSequence(button.dataset.seqDuplicate);
          if (template) void this.openSequenceEditor("duplicate", template, button);
          return;
        }
        if (button.dataset.seqEdit) {
          const template = this.app.userSequences.find(
            (item) => item.id === button.dataset.seqEdit,
          );
          if (template) void this.openSequenceEditor("edit", template, button);
          return;
        }
        if (button.dataset.seqDelete) {
          void this.confirmDeleteSequence(button.dataset.seqDelete, button);
        }
      },
      { signal },
    );
  }

  private setBoardMode(mode: BoardMode): void {
    const isTimer = mode === "timer";
    this.timerPanel.hidden = !isTimer;
    this.sequencesPanel.hidden = isTimer;
    this.modeTimerButton.setAttribute("aria-pressed", String(isTimer));
    this.modeSequencesButton.setAttribute("aria-pressed", String(!isTimer));
    this.boardTitleEl.textContent = isTimer ? "수업 프리셋" : "수업 리듬";
    this.boardSubTimerEl.hidden = !isTimer;
    this.boardSubSequencesEl.hidden = isTimer;
    if (!isTimer) this.syncSequencesPanel(true);
  }

  private sequenceTemplates(): SequenceTemplate[] {
    return [...BUILT_IN_SEQUENCES, ...this.app.userSequences];
  }

  private syncSequencesPanel(force = false): void {
    const signature = JSON.stringify(this.app.userSequences);
    if (!force && this.sequencesRendered && signature === this.sequencesSignature) {
      return;
    }
    this.sequencesSignature = signature;
    this.sequencesRendered = true;
    this.renderSequencesPanel();
  }

  private renderSequencesPanel(): void {
    const templates = this.sequenceTemplates();
    const cards = templates
      .map((template, index) => {
        const id = escapeHtml(template.id);
        const label = escapeHtml(template.label);
        const editable = !template.builtIn;
        const badge = template.builtIn ? "기본" : "내 리듬";
        return (
          `<li class="sequence-card" data-sequence-card="${id}">` +
          `<div class="sequence-card__body">` +
          `<div class="sequence-card__top"><span class="sequence-card__index">${String(index + 1).padStart(2, "0")}</span>` +
          `<span class="sequence-card__badge${editable ? " sequence-card__badge--mine" : ""}">${badge}</span></div>` +
          `<h3 class="sequence-card__title">${label}</h3>` +
          `<p class="sequence-card__steps">${escapeHtml(sequenceStepsSummary(template.steps))}</p>` +
          `<p class="sequence-card__meta">${template.steps.length}단계 · 총 ${sequenceTotalMinutes(template)}분</p>` +
          `</div>` +
          `<div class="sequence-card__actions">` +
          `<button type="button" class="btn btn--primary sequence-start" data-seq-start="${id}" aria-label="${label} 시작">${icon("play")}<span>시작</span></button>` +
          `<div class="sequence-card__secondary">` +
          (editable
            ? `<button type="button" class="btn btn--outline btn--small" data-seq-edit="${id}" aria-label="${label} 편집">${icon("edit")}<span>편집</span></button>` +
              `<button type="button" class="btn btn--outline btn--small" data-seq-delete="${id}" aria-label="${label} 삭제">${icon("trash")}<span>삭제</span></button>`
            : `<button type="button" class="btn btn--outline btn--small" data-seq-duplicate="${id}" aria-label="${label} 복제">${icon("copy")}<span>복제</span></button>`) +
          `</div>` +
          `</div>` +
          `</li>`
        );
      })
      .join("");

    this.sequencesPanel.innerHTML =
      `<div class="sequence-panel__head">` +
      `<button type="button" class="btn btn--outline" id="new-sequence-btn">${icon("plus")}<span>새 수업 리듬 만들기</span></button>` +
      `<p class="sequence-panel__count">내 수업 리듬 ${this.app.userSequences.length}/${MAX_USER_SEQUENCES}</p>` +
      `</div>` +
      `<ul class="sequence-list">${cards}</ul>`;

    this.sequencesPanel
      .querySelector("#new-sequence-btn")
      ?.addEventListener("click", (event) => {
        void this.openSequenceEditor(
          "create",
          null,
          event.currentTarget as HTMLElement,
        );
      });
  }

  private async openSequenceEditor(
    mode: "create" | "edit" | "duplicate",
    template: SequenceTemplate | null,
    opener?: HTMLElement,
  ): Promise<void> {
    const result = await this.options.sequenceEditor.open(
      {
        mode,
        ...(template ? { template } : {}),
      },
      opener,
    );
    if (!result) return;
    const saved = this.app.saveUserSequence(result);
    if (!saved) return;
    // The modal restored focus to its opener, which may just have been
    // re-rendered. Move focus to the saved sequence's start button.
    this.syncSequencesPanel(true);
    const start = this.sequencesPanel.querySelector<HTMLButtonElement>(
      `[data-sequence-card="${saved.id}"] [data-seq-start]`,
    );
    start?.focus();
  }

  private async confirmDeleteSequence(
    id: string,
    opener?: HTMLElement,
  ): Promise<void> {
    const template = this.app.userSequences.find((item) => item.id === id);
    if (!template) return;
    const confirmed = await this.options.confirmDialog.open(
      {
        title: "수업 리듬을 삭제할까요?",
        message: `“${template.label}” 수업 리듬을 삭제합니다. 되돌릴 수 없어요.`,
        confirmLabel: "삭제",
        cancelLabel: "취소",
        tone: "danger",
      },
      opener,
    );
    if (!confirmed) return;
    this.app.deleteUserSequence(id);
    this.syncSequencesPanel(true);
    this.sequencesPanel
      .querySelector<HTMLButtonElement>("#new-sequence-btn")
      ?.focus();
  }

  private renderPresets(): void {
    const builtInTiles = BUILT_IN_PRESETS.map((preset, index) =>
      presetTileMarkup(preset, index),
    ).join("");
    const userTiles = this.app.userPresets
      .map((preset, index) =>
        userPresetTileMarkup(preset, BUILT_IN_PRESETS.length + index),
      )
      .join("");
    const customIndex = BUILT_IN_PRESETS.length + this.app.userPresets.length;
    this.presetGrid.innerHTML =
      builtInTiles +
      userTiles +
      customTileMarkup(customIndex, this.app.settings.customMinutes);
    this.presetsSignature = JSON.stringify(this.app.userPresets);
    this.bindCustomForm();
  }

  private syncPresets(): void {
    const signature = JSON.stringify(this.app.userPresets);
    if (signature !== this.presetsSignature) {
      this.renderPresets();
    } else if (
      this.customInput &&
      document.activeElement !== this.customInput &&
      this.customInput.value !== String(this.app.settings.customMinutes)
    ) {
      this.customInput.value = String(this.app.settings.customMinutes);
    }
  }

  private bindCustomForm(): void {
    const form = this.presetGrid.querySelector<HTMLFormElement>("#custom-form");
    const input = this.presetGrid.querySelector<HTMLInputElement>("#custom-minutes");
    const error = this.presetGrid.querySelector<HTMLElement>("#custom-error");
    if (!form || !input || !error) return;
    this.customInput = input;
    this.customError = error;

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const raw = input.value.trim();
      const minutes = Number(raw);
      const valid =
        raw !== "" &&
        Number.isInteger(minutes) &&
        minutes >= 1 &&
        minutes <= 180;

      if (!valid) {
        this.showCustomError();
        input.focus();
        return;
      }
      this.clearCustomError();
      this.app.startCustom(minutes);
    });

    input.addEventListener("input", () => {
      if (!error.hidden) this.clearCustomError();
    });
  }

  private showCustomError(): void {
    if (!this.customError || !this.customInput) return;
    this.customError.textContent = "1에서 180 사이의 정수를 입력해 주세요.";
    this.customError.hidden = false;
    this.customInput.setAttribute("aria-invalid", "true");
  }

  private clearCustomError(): void {
    if (!this.customError || !this.customInput) return;
    this.customError.hidden = true;
    this.customError.textContent = "";
    this.customInput.removeAttribute("aria-invalid");
  }

  private syncRecent(): void {
    const signature = JSON.stringify(this.app.recent);
    if (signature === this.recentSignature) return;
    this.renderRecent();
  }

  private quickStartLabel(): string {
    const last = this.app.recent[0];
    return last ? recentTimerLabel(last) : "발표 3분";
  }

  private renderRecent(): void {
    this.recentSignature = JSON.stringify(this.app.recent);
    const entries = this.app.recent.slice(0, RECENT_DISPLAY_LIMIT);
    if (entries.length === 0) {
      this.recentEl.innerHTML =
        `<p class="recent-empty">아직 사용한 프리셋이 없어요.</p>`;
      return;
    }

    this.recentEl.innerHTML =
      `<ul class="recent-list">` +
      entries
        .map((entry) => {
          const label = recentLabel(entry);
          const userAttrs = entry.userPresetId
            ? ` data-recent-user="${escapeHtml(entry.userPresetId)}"`
            : "";
          const labelAttr = entry.label
            ? ` data-recent-label="${escapeHtml(entry.label)}"`
            : "";
          return (
            `<li><button type="button" class="recent-chip" data-recent-preset="${entry.presetId}" data-recent-minutes="${entry.minutes}"${userAttrs}${labelAttr} ` +
            `aria-label="최근 사용: ${escapeHtml(label)} 시작">${escapeHtml(label)}</button></li>`
          );
        })
        .join("") +
      `</ul>`;
  }

  private syncStatus(): void {
    const { settings, muted, voiceStatus } = this.app;
    let voiceLabel = "음성 켜짐";
    if (settings.examMode) {
      voiceLabel = "시험 모드 (무음)";
    } else if (muted || !settings.voiceEnabled) {
      voiceLabel = "음성 꺼짐";
    } else if (voiceStatus === "unavailable") {
      voiceLabel = "차임·화면으로 안내";
    } else if (voiceStatus === "checking") {
      voiceLabel = "음성 준비 중";
    }
    this.voiceStateEl.textContent = voiceLabel;
    this.focusStateEl.textContent = FOCUS_SOUND_LABELS[settings.focusSound];
    this.spaceHintEl.textContent = `${this.quickStartLabel()} 시작`;
  }
}
