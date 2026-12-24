import type { TalkingTimerApp } from "../app/store";
import {
  BUILT_IN_PRESETS,
  CUSTOM_PRESET_PURPOSE,
  isBuiltInPresetId,
  isPresetId,
} from "../domain/presets";
import { formatRemaining, MINUTE_MS } from "../domain/timer";
import type { FocusSound, RecentPreset, TimerPreset } from "../domain/types";
import {
  RECENT_DISPLAY_LIMIT,
  recentLabel,
  recentTimerLabel,
} from "../storage/local";
import { escapeHtml } from "./html";
import { icon } from "./icons";
import { brandMarkup, voiceNoticeMarkup } from "./partials";

const FOCUS_SOUND_LABELS: Record<FocusSound, string> = {
  none: "무음",
  white: "화이트",
  pink: "핑크",
  brown: "브라운",
  rain: "빗소리",
};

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

export class HomeView {
  private readonly abort = new AbortController();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly recentEl: HTMLElement;
  private readonly voiceStateEl: HTMLElement;
  private readonly focusStateEl: HTMLElement;
  private readonly spaceHintEl: HTMLElement;
  private readonly customForm: HTMLFormElement;
  private readonly customInput: HTMLInputElement;
  private readonly customError: HTMLElement;

  constructor(
    private readonly app: TalkingTimerApp,
    private readonly container: HTMLElement,
    private readonly onOpenUpdateLog: () => void,
  ) {
    this.container.innerHTML = this.template();

    this.recentEl = this.query("#recent-list");
    this.voiceStateEl = this.query("#home-voice-state");
    this.focusStateEl = this.query("#home-focus-state");
    this.spaceHintEl = this.query("#home-space-hint");
    this.customForm = this.query<HTMLFormElement>("#custom-form");
    this.customInput = this.query<HTMLInputElement>("#custom-minutes");
    this.customError = this.query("#custom-error");

    this.renderRecent();
    this.syncStatus();
    this.bind();

    this.unsubscribers.push(
      this.app.on("state", () => this.syncStatus()),
      this.app.on("voice", () => this.syncStatus()),
    );
  }

  destroy(): void {
    this.abort.abort();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;
  }

  private query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.container.querySelector<T>(selector);
    if (!element) throw new Error(`Home view is missing ${selector}`);
    return element;
  }

  private template(): string {
    const tiles = BUILT_IN_PRESETS.map((preset, index) =>
      presetTileMarkup(preset, index),
    ).join("");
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
      `<p class="hero-shortcut"><kbd>Space</kbd><span id="home-space-hint">${escapeHtml(quickLabel)} 시작</span></p>` +
      `</div>` +
      `</div>` +
      `</section>` +
      `<section class="home-board" aria-labelledby="presets-title">` +
      `<div class="board-head">` +
      `<h2 class="board-title" id="presets-title">수업 프리셋</h2>` +
      `<p class="board-sub">버튼을 누르면 바로 시작합니다. <span class="board-key"><kbd>N</kbd> 다음 프리셋</span></p>` +
      `</div>` +
      `<div class="preset-grid">` +
      tiles +
      `<form class="preset-tile preset-tile--custom" id="custom-form" novalidate>` +
      `<div class="tile-top"><span class="tile-index">06</span><span class="tile-purpose">${CUSTOM_PRESET_PURPOSE}</span></div>` +
      `<label class="custom-label" for="custom-minutes">사용자 지정 시간 <span class="custom-range" id="custom-range">1~180분</span></label>` +
      `<div class="custom-row">` +
      `<span class="custom-field"><input id="custom-minutes" name="custom-minutes" type="number" inputmode="numeric" min="1" max="180" step="1" autocomplete="off" value="${this.app.settings.customMinutes}" aria-describedby="custom-range custom-error" /><span class="custom-unit" aria-hidden="true">분</span></span>` +
      `<button type="submit" class="custom-submit">${icon("play")}<span>시작</span></button>` +
      `</div>` +
      `<p class="field-error" id="custom-error" role="alert" hidden></p>` +
      `</form>` +
      `</div>` +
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
      () => this.onOpenUpdateLog(),
      { signal },
    );

    this.query(".preset-grid").addEventListener(
      "click",
      (event) => {
        const target = event.target as Element | null;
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
        const entry: RecentPreset = {
          presetId,
          minutes,
          usedAt: Date.now(),
        };
        this.app.startRecent(entry);
      },
      { signal },
    );

    this.customForm.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        const raw = this.customInput.value.trim();
        const minutes = Number(raw);
        const valid =
          raw !== "" &&
          Number.isInteger(minutes) &&
          minutes >= 1 &&
          minutes <= 180;

        if (!valid) {
          this.showCustomError();
          this.customInput.focus();
          return;
        }
        this.clearCustomError();
        this.app.startCustom(minutes);
      },
      { signal },
    );

    this.customInput.addEventListener(
      "input",
      () => {
        if (!this.customError.hidden) this.clearCustomError();
      },
      { signal },
    );
  }

  private showCustomError(): void {
    this.customError.textContent = "1에서 180 사이의 정수를 입력해 주세요.";
    this.customError.hidden = false;
    this.customInput.setAttribute("aria-invalid", "true");
  }

  private clearCustomError(): void {
    this.customError.hidden = true;
    this.customError.textContent = "";
    this.customInput.removeAttribute("aria-invalid");
  }

  private quickStartLabel(): string {
    const last = this.app.recent[0];
    return last ? recentTimerLabel(last) : "발표 3분";
  }

  private renderRecent(): void {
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
          return (
            `<li><button type="button" class="recent-chip" data-recent-preset="${entry.presetId}" data-recent-minutes="${entry.minutes}" ` +
            `aria-label="최근 사용: ${escapeHtml(label)} 시작">${escapeHtml(label)}</button></li>`
          );
        })
        .join("") +
      `</ul>`;
  }

  private syncStatus(): void {
    const { settings, muted, voiceStatus } = this.app;
    let voiceLabel = "음성 켜짐";
    if (muted || !settings.voiceEnabled) {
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
