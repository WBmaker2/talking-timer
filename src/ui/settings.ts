import type { TalkingTimerApp } from "../app/store";
import type { Settings } from "../domain/types";
import { escapeHtml } from "./html";
import { icon } from "./icons";
import { VOICE_UNAVAILABLE_TEXT, voiceNoticeMarkup } from "./partials";
import type { ConfirmDialog } from "./confirm-dialog";

interface Option {
  value: string;
  label: string;
}

const VOICE_RATE_OPTIONS: readonly Option[] = [
  { value: "0.8", label: "0.8x" },
  { value: "0.9", label: "0.9x" },
  { value: "1", label: "1.0x" },
  { value: "1.1", label: "1.1x" },
  { value: "1.2", label: "1.2x" },
];

const FOCUS_SOUND_OPTIONS: readonly Option[] = [
  { value: "none", label: "무음" },
  { value: "white", label: "화이트" },
  { value: "pink", label: "핑크" },
  { value: "brown", label: "브라운" },
  { value: "rain", label: "빗소리" },
];

const THEME_OPTIONS: readonly Option[] = [
  { value: "light", label: "밝게" },
  { value: "dark", label: "어둡게" },
  { value: "contrast", label: "고대비" },
];

function optionsMarkup(options: readonly Option[], selected: string): string {
  return options
    .map(
      (option) =>
        `<option value="${escapeHtml(option.value)}"${
          option.value === selected ? " selected" : ""
        }>${escapeHtml(option.label)}</option>`,
    )
    .join("");
}

function toggleRow(
  key: keyof Settings,
  label: string,
  description: string,
  checked: boolean,
  descriptionClass = "",
): string {
  const id = `set-${key}`;
  const descId = `desc-${key}`;
  const safeDescription = escapeHtml(description);
  const descClass = descriptionClass
    ? `setting-desc ${descriptionClass}`
    : "setting-desc";
  return (
    `<div class="setting-row">` +
    `<div class="setting-copy">` +
    `<label class="setting-label" for="${id}">${escapeHtml(label)}</label>` +
    `<p class="${descClass}" id="${descId}">${safeDescription}</p>` +
    `</div>` +
    `<div class="setting-control setting-control--toggle">` +
    `<span class="toggle-state" data-state-for="${key}" aria-hidden="true">${checked ? "켜짐" : "꺼짐"}</span>` +
    `<span class="toggle">` +
    `<input type="checkbox" role="switch" id="${id}" data-setting="${key}" aria-describedby="${descId}"${checked ? " checked" : ""} />` +
    `<span class="toggle-track" aria-hidden="true"><span class="toggle-thumb"></span></span>` +
    `</span>` +
    `</div>` +
    `</div>`
  );
}

function selectRow(
  key: keyof Settings,
  label: string,
  description: string,
  options: readonly Option[],
  selected: string,
): string {
  const id = `set-${key}`;
  const descId = `desc-${key}`;
  return (
    `<div class="setting-row">` +
    `<div class="setting-copy">` +
    `<label class="setting-label" for="${id}">${escapeHtml(label)}</label>` +
    `<p class="setting-desc" id="${descId}">${escapeHtml(description)}</p>` +
    `</div>` +
    `<div class="setting-control">` +
    `<span class="select-wrap">` +
    `<select id="${id}" data-setting="${key}" aria-describedby="${descId}">${optionsMarkup(options, selected)}</select>` +
    `${icon("chevronDown", "select-arrow")}` +
    `</span>` +
    `</div>` +
    `</div>`
  );
}

function rangeRow(
  key: keyof Settings,
  label: string,
  description: string,
  value: number,
): string {
  const id = `set-${key}`;
  const descId = `desc-${key}`;
  const outputId = `output-${key}`;
  return (
    `<div class="setting-row setting-row--range">` +
    `<div class="setting-copy">` +
    `<label class="setting-label" for="${id}">${escapeHtml(label)}</label>` +
    `<p class="setting-desc" id="${descId}">${escapeHtml(description)}</p>` +
    `</div>` +
    `<div class="setting-control setting-control--range">` +
    `<input type="range" id="${id}" data-setting="${key}" min="0" max="100" step="1" value="${value}" aria-describedby="${descId}" aria-valuetext="${value}퍼센트" />` +
    `<output class="range-output" id="${outputId}" for="${id}">${value}%</output>` +
    `</div>` +
    `</div>`
  );
}

export class SettingsView {
  private readonly abort = new AbortController();
  private readonly unsubscribers: Array<() => void> = [];

  constructor(
    private readonly app: TalkingTimerApp,
    private readonly container: HTMLElement,
    private readonly confirmDialog: ConfirmDialog,
  ) {
    this.container.innerHTML = this.template();
    this.bind();
    this.refreshFromSettings();
    this.syncVoiceWarnings();
    this.unsubscribers.push(
      this.app.on("voice", () => this.syncVoiceWarnings()),
      this.app.on("state", () => this.syncVoiceWarnings()),
    );
  }

  destroy(): void {
    this.abort.abort();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;
  }

  private template(): string {
    const s = this.app.settings;
    const wakeSupported = this.app.wakeLockSupported;
    const wakeDescription = wakeSupported
      ? "타이머가 실행되는 동안 화면이 자동으로 꺼지지 않게 해요."
      : "이 브라우저는 화면 자동 꺼짐 방지를 지원하지 않아요.";

    return (
      `<div class="page page--settings">` +
      `<header class="topbar topbar--settings">` +
      `<button type="button" class="btn btn--top" id="settings-back-btn">${icon("arrowLeft")}<span>뒤로</span></button>` +
      `<div class="brand brand--compact"><span class="brand-mark brand-mark--small" aria-hidden="true">${icon("clock")}</span><span class="brand-name brand-name--small">말하는 교실 타이머</span></div>` +
      `</header>` +
      voiceNoticeMarkup() +
      `<main class="settings-main" id="main-content" tabindex="-1">` +
      `<aside class="settings-aside">` +
      `<p class="settings-kicker"><span class="hero-kicker__square" aria-hidden="true"></span>이 기기에만 저장</p>` +
      `<h1 class="settings-title">설정</h1>` +
      `<p class="settings-lede">소리와 화면 방식은 이 브라우저에만 저장돼요. 계정도, 서버도 필요 없습니다.</p>` +
      `<div class="settings-aside__note">` +
      `<h2 class="aside-note-title">수업 준비는 가볍게</h2>` +
      `<p>설정을 바꾸면 바로 저장되고, 타이머를 시작할 때 그대로 적용돼요. 진행 중에는 언제든 이 화면에서 소리와 화면을 바꿀 수 있습니다.</p>` +
      `</div>` +
      `</aside>` +
      `<div class="settings-content">` +
      `<section class="settings-section" aria-labelledby="settings-voice-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">01</span><h2 id="settings-voice-title">음성 안내</h2></div>` +
      toggleRow("voiceEnabled", "음성 안내", "시작·중간·종료 안내를 한국어 음성으로 읽어요.", s.voiceEnabled) +
      selectRow("voiceRate", "음성 속도", "빠르거나 느리게 듣고 싶을 때 조절해요.", VOICE_RATE_OPTIONS, String(s.voiceRate)) +
      toggleRow("announce5", "5분 전 안내", "전체 시간이 8분을 넘을 때만 알려요.", s.announce5) +
      toggleRow("announce1", "1분 전 안내", "전체 시간이 1분 30초를 넘을 때만 알려요.", s.announce1) +
      toggleRow("announce10", "10초 전 안내", "기본은 꺼져 있어요. 필요할 때만 켜세요.", s.announce10) +
      `<p class="callout" data-voice-warning role="status" hidden>${icon("info")}<span>${VOICE_UNAVAILABLE_TEXT}</span></p>` +
      `<p class="help-note">음성은 이 기기의 음성 엔진을 사용해요. 기기에 저장된 음성을 쓰면 오프라인에서도 들을 수 있지만, 일부 온라인 음성은 네트워크를 사용할 수 있어요. 브라우저가 백그라운드에서는 음성·차임 재생을 막을 수 있습니다.</p>` +
      `</section>` +
      `<section class="settings-section" aria-labelledby="settings-sound-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">02</span><h2 id="settings-sound-title">소리</h2></div>` +
      toggleRow("chimeEnabled", "종료 차임", "타이머가 끝날 때 두 번 울리는 차임을 재생해요.", s.chimeEnabled) +
      selectRow("focusSound", "집중 소리", "타이머가 실행되는 동안에만 들려요. 기본은 무음이에요.", FOCUS_SOUND_OPTIONS, s.focusSound) +
      rangeRow("focusVolume", "집중 소리 볼륨", "0%는 소리가 나지 않고 100%는 가장 크게 들려요.", s.focusVolume) +
      `</section>` +
      `<section class="settings-section" aria-labelledby="settings-screen-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">03</span><h2 id="settings-screen-title">화면과 접근성</h2></div>` +
      selectRow("theme", "화면 테마", "밝게, 어둡게, 고대비 중에서 골라요.", THEME_OPTIONS, s.theme) +
      toggleRow("reducedMotion", "모션 줄이기", "진행 막대와 배너 움직임을 최소화해요. 기기의 ‘동작 줄이기’ 설정도 함께 반영돼요.", s.reducedMotion) +
      toggleRow(
        "wakeLock",
        "화면 자동 꺼짐 방지",
        wakeDescription,
        s.wakeLock,
        wakeSupported ? "" : "setting-desc--warning",
      ) +
      `</section>` +
      `<div class="settings-actions">` +
      `<button type="button" class="btn btn--outline" id="settings-reset-btn">${icon("restart")}<span>설정 초기화</span></button>` +
      `</div>` +
      `</div>` +
      `</main>` +
      `</div>`
    );
  }

  private bind(): void {
    const signal = this.abort.signal;
    const root = this.container;

    root.querySelector("#settings-back-btn")?.addEventListener(
      "click",
      () => this.app.backFromSettings(),
      { signal },
    );

    root.addEventListener(
      "change",
      (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement) {
          if (target.type === "range") {
            this.applyRange(target);
            return;
          }
          if (target.type === "checkbox") {
            this.applyToggle(target);
          }
          return;
        }
        if (target instanceof HTMLSelectElement) {
          this.applySelect(target);
        }
      },
      { signal },
    );

    root.addEventListener(
      "input",
      (event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && target.type === "range") {
          this.applyRange(target);
        }
      },
      { signal },
    );

    root.querySelector("#settings-reset-btn")?.addEventListener(
      "click",
      () => {
        void this.requestReset();
      },
      { signal },
    );
  }

  private applyToggle(input: HTMLInputElement): void {
    const key = input.dataset.setting;
    switch (key) {
      case "voiceEnabled":
        this.app.updateSettings({ voiceEnabled: input.checked });
        break;
      case "announce5":
        this.app.updateSettings({ announce5: input.checked });
        break;
      case "announce1":
        this.app.updateSettings({ announce1: input.checked });
        break;
      case "announce10":
        this.app.updateSettings({ announce10: input.checked });
        break;
      case "chimeEnabled":
        this.app.updateSettings({ chimeEnabled: input.checked });
        break;
      case "reducedMotion":
        this.app.updateSettings({ reducedMotion: input.checked });
        break;
      case "wakeLock":
        this.app.updateSettings({ wakeLock: input.checked });
        break;
      default:
        return;
    }
    this.syncToggleLabels();
  }

  private applySelect(select: HTMLSelectElement): void {
    const key = select.dataset.setting;
    switch (key) {
      case "voiceRate":
        this.app.updateSettings({ voiceRate: Number(select.value) as Settings["voiceRate"] });
        break;
      case "focusSound":
        this.app.updateSettings({ focusSound: select.value as Settings["focusSound"] });
        break;
      case "theme":
        this.app.updateSettings({ theme: select.value as Settings["theme"] });
        break;
      default:
        break;
    }
  }

  private applyRange(input: HTMLInputElement): void {
    if (input.dataset.setting !== "focusVolume") return;
    const raw = Number(input.value);
    const value = Number.isFinite(raw)
      ? Math.min(100, Math.max(0, Math.round(raw)))
      : 0;
    const output = this.container.querySelector<HTMLOutputElement>(
      "#output-focusVolume",
    );
    if (output) output.textContent = `${value}%`;
    input.setAttribute("aria-valuetext", `${value}퍼센트`);
    if (value !== this.app.settings.focusVolume) {
      this.app.updateSettings({ focusVolume: value });
    }
  }

  private syncToggleLabels(): void {
    this.container
      .querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-setting]')
      .forEach((input) => {
        const state = this.container.querySelector<HTMLElement>(
          `[data-state-for="${input.dataset.setting}"]`,
        );
        if (state) state.textContent = input.checked ? "켜짐" : "꺼짐";
      });
  }

  /** Re-reads settings into every control; used after 설정 초기화. */
  private refreshFromSettings(): void {
    const s = this.app.settings;
    this.container
      .querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-setting]')
      .forEach((input) => {
        const key = input.dataset.setting as keyof Settings | undefined;
        if (key) input.checked = Boolean(s[key]);
      });
    this.container
      .querySelectorAll<HTMLSelectElement>("select[data-setting]")
      .forEach((select) => {
        const key = select.dataset.setting as keyof Settings | undefined;
        if (key) select.value = String(s[key]);
      });
    const range = this.container.querySelector<HTMLInputElement>(
      "#set-focusVolume",
    );
    const output = this.container.querySelector<HTMLOutputElement>(
      "#output-focusVolume",
    );
    if (range) {
      range.value = String(s.focusVolume);
      range.setAttribute("aria-valuetext", `${s.focusVolume}퍼센트`);
    }
    if (output) output.textContent = `${s.focusVolume}%`;
    this.syncToggleLabels();
  }

  private syncVoiceWarnings(): void {
    const unavailable = this.app.voiceStatus === "unavailable";
    this.container
      .querySelectorAll<HTMLElement>("[data-voice-warning]")
      .forEach((warning) => {
        warning.hidden = !unavailable;
      });
  }

  private async requestReset(): Promise<void> {
    const confirmed = await this.confirmDialog.open({
      title: "설정을 처음 값으로 되돌릴까요?",
      message: "음성, 소리, 화면 설정이 기본값으로 돌아가요.",
      confirmLabel: "되돌리기",
      cancelLabel: "취소",
      tone: "danger",
    });
    if (!confirmed) return;
    this.app.resetSettings();
    this.refreshFromSettings();
  }
}
