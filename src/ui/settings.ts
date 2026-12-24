import type { TalkingTimerApp } from "../app/store";
import { APP_URL, APP_VERSION } from "../app/version";
import {
  LIBRARY_IMPORT_ERROR_MESSAGES,
  MAX_LIBRARY_FILE_BYTES,
  getEffectiveAnnouncementTemplate,
} from "../domain/library";
import {
  BUILT_IN_PRESETS,
  MAX_ANNOUNCEMENT_LENGTH,
  fillAnnouncement,
  getBuiltInPreset,
  isBuiltInPresetId,
} from "../domain/presets";
import type {
  AnnouncementField,
  BuiltInPresetId,
  Settings,
} from "../domain/types";
import type { ConfirmDialog } from "./confirm-dialog";
import { escapeHtml } from "./html";
import { icon } from "./icons";
import { VOICE_UNAVAILABLE_TEXT, voiceNoticeMarkup } from "./partials";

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
  { value: "chalkboard", label: "칠판" },
];

const CHIME_PATTERN_OPTIONS: readonly Option[] = [
  { value: "double", label: "두 번 (기본)" },
  { value: "triple", label: "세 번" },
];

const AUTO_RETURN_OPTIONS: readonly Option[] = [
  { value: "0", label: "사용 안 함" },
  { value: "10", label: "10초" },
  { value: "30", label: "30초" },
];

export interface SettingsViewActions {
  openUpdateLog: (opener?: HTMLElement) => void;
  openShortcutHelp: (opener?: HTMLElement) => void;
}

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
  const descClass = descriptionClass
    ? `setting-desc ${descriptionClass}`
    : "setting-desc";
  return (
    `<div class="setting-row">` +
    `<div class="setting-copy">` +
    `<label class="setting-label" for="${id}">${escapeHtml(label)}</label>` +
    `<p class="${descClass}" id="${descId}">${escapeHtml(description)}</p>` +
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

function previewButton(id: string, label: string, iconName: Parameters<typeof icon>[0]): string {
  return `<button type="button" class="btn btn--outline btn--small settings-preview-btn" id="${id}">${icon(iconName)}<span>${escapeHtml(label)}</span></button>`;
}

export class SettingsView {
  private readonly abort = new AbortController();
  private readonly unsubscribers: Array<() => void> = [];

  private selectedAnnouncementPreset: BuiltInPresetId = "presentation3";
  private voiceSignature = "";

  constructor(
    private readonly app: TalkingTimerApp,
    private readonly container: HTMLElement,
    private readonly confirmDialog: ConfirmDialog,
    private readonly actions: SettingsViewActions,
  ) {
    this.container.innerHTML = this.template();
    this.bind();
    this.refreshFromSettings();
    this.syncVoiceOptions(true);
    this.loadAnnouncementFields();
    this.syncVoiceWarnings();
    this.syncAppInfo();

    this.unsubscribers.push(
      this.app.on("voice", () => {
        this.syncVoiceWarnings();
        this.syncVoiceOptions();
        this.syncAppInfo();
      }),
      this.app.on("state", () => {
        this.syncVoiceWarnings();
        this.syncAppInfo();
      }),
    );
  }

  destroy(): void {
    this.abort.abort();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;
  }

  private q<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.container.querySelector<T>(selector);
    if (!element) throw new Error(`Settings view is missing ${selector}`);
    return element;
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

      // 01 Voice
      `<section class="settings-section" aria-labelledby="settings-voice-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">01</span><h2 id="settings-voice-title">음성 안내</h2></div>` +
      toggleRow("voiceEnabled", "음성 안내", "시작·중간·종료 안내를 한국어 음성으로 읽어요.", s.voiceEnabled) +
      selectRow("voiceRate", "음성 속도", "빠르거나 느리게 듣고 싶을 때 조절해요.", VOICE_RATE_OPTIONS, String(s.voiceRate)) +
      `<div class="setting-row" id="voice-picker-row">` +
      `<div class="setting-copy"><label class="setting-label" for="set-preferredVoice">한국어 음성</label>` +
      `<p class="setting-desc" id="desc-preferredVoice">기기에 저장된 음성을 고르면 오프라인에서도 안정적이에요. 선택한 음성이 없어지면 자동으로 다른 한국어 음성을 써요.</p></div>` +
      `<div class="setting-control"><span class="select-wrap select-wrap--wide"><select id="set-preferredVoice" aria-describedby="desc-preferredVoice"><option value="">자동 (기기에 저장된 음성 우선)</option></select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `</div>` +
      toggleRow("announce5", "5분 전 안내", "전체 시간이 8분을 넘을 때만 알려요.", s.announce5) +
      toggleRow("announce1", "1분 전 안내", "전체 시간이 1분 30초를 넘을 때만 알려요.", s.announce1) +
      toggleRow("announce10", "10초 전 안내", "기본은 꺼져 있어요. 필요할 때만 켜세요.", s.announce10) +
      `<div class="settings-inline-actions">${previewButton("preview-voice-btn", "음성 미리 듣기", "volume")}</div>` +
      `<p class="callout" data-voice-warning role="status" hidden>${icon("info")}<span>${VOICE_UNAVAILABLE_TEXT}</span></p>` +
      `<p class="help-note">음성은 이 기기의 음성 엔진을 사용해요. 기기에 저장된 음성을 쓰면 오프라인에서도 들을 수 있지만, 일부 온라인 음성은 네트워크를 사용할 수 있어요. 브라우저가 백그라운드에서는 음성·차임 재생을 막을 수 있습니다.</p>` +
      `</section>` +

      // 02 Sound
      `<section class="settings-section" aria-labelledby="settings-sound-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">02</span><h2 id="settings-sound-title">소리</h2></div>` +
      toggleRow("chimeEnabled", "종료 차임", "타이머가 끝날 때 차임을 재생해요.", s.chimeEnabled) +
      selectRow("chimePattern", "차임 패턴", "종료 차임을 두 번 또는 세 번 울려요. TTS가 없는 기기에서는 세 번이 구분에 도움이 돼요.", CHIME_PATTERN_OPTIONS, s.chimePattern) +
      `<div class="settings-inline-actions">${previewButton("preview-chime-btn", "차임 미리 듣기", "volume")}</div>` +
      selectRow("focusSound", "집중 소리", "타이머가 실행되는 동안에만 들려요. 기본은 무음이에요.", FOCUS_SOUND_OPTIONS, s.focusSound) +
      rangeRow("focusVolume", "집중 소리 볼륨", "0%는 소리가 나지 않고 100%는 가장 크게 들려요.", s.focusVolume) +
      `<div class="settings-inline-actions">${previewButton("preview-focus-btn", "집중 소리 미리 듣기", "waves")}</div>` +
      `<p class="help-note">미리 듣기는 소리를 확인하기 위한 버튼이며, 시험 모드에서도 직접 누르면 들을 수 있어요. 집중 소리 미리 듣기는 4초 동안 재생돼요.</p>` +
      `</section>` +

      // 03 Screen & accessibility
      `<section class="settings-section" aria-labelledby="settings-screen-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">03</span><h2 id="settings-screen-title">화면과 접근성</h2></div>` +
      selectRow("theme", "화면 테마", "밝게, 어둡게, 고대비, 칠판 중에서 골라요.", THEME_OPTIONS, s.theme) +
      toggleRow("reducedMotion", "모션 줄이기", "진행 막대와 배너 움직임을 최소화해요. 기기의 ‘동작 줄이기’ 설정도 함께 반영돼요.", s.reducedMotion) +
      toggleRow("examMode", "시험 모드", "음성·차임·집중 소리를 모두 끄고 큰 숫자와 자막만으로 진행해요. 시험 중 실수로 소리가 켜지지 않아요.", s.examMode) +
      toggleRow("fullscreenOnStart", "시작할 때 전체 화면", "타이머나 수업 리듬을 시작할 때 전체 화면으로 전환해요. 지원하지 않는 브라우저에서는 동작하지 않아요.", s.fullscreenOnStart) +
      selectRow("autoReturnSeconds", "종료 후 자동 홈 복귀", "타이머나 수업 리듬이 완전히 끝난 뒤 정해진 시간이 지나면 홈으로 돌아가요.", AUTO_RETURN_OPTIONS, String(s.autoReturnSeconds)) +
      toggleRow(
        "wakeLock",
        "화면 자동 꺼짐 방지",
        wakeDescription,
        s.wakeLock,
        wakeSupported ? "" : "setting-desc--warning",
      ) +
      `</section>` +

      // 04 Announcements & sharing
      `<section class="settings-section" aria-labelledby="settings-share-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">04</span><h2 id="settings-share-title">문구와 공유</h2></div>` +
      `<div class="setting-row">` +
      `<div class="setting-copy"><label class="setting-label" for="announcement-preset-select">편집할 프리셋</label>` +
      `<p class="setting-desc" id="desc-announcement-preset">기본 프리셋 5종의 시작·종료 문구를 바꿀 수 있어요. 1분 전·5분 전·10초 전 문구는 그대로 유지돼요.</p></div>` +
      `<div class="setting-control"><span class="select-wrap"><select id="announcement-preset-select" aria-describedby="desc-announcement-preset">${BUILT_IN_PRESETS.map(
        (preset) =>
          `<option value="${preset.id}">${escapeHtml(preset.label)}</option>`,
      ).join("")}</select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `</div>` +
      `<div class="announcement-editor">` +
      `<div class="ann-field">` +
      `<div class="ann-field__head"><label class="setting-label" for="announcement-start">시작 문구</label><span class="char-count" id="announcement-start-count">0/${MAX_ANNOUNCEMENT_LENGTH}</span></div>` +
      `<input class="seq-input" id="announcement-start" type="text" maxlength="${MAX_ANNOUNCEMENT_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="announcement-start-help announcement-start-preview announcement-start-error" />` +
      `<p class="field-help" id="announcement-start-help">비워 둘 수 없어요. <code>{분}</code>을 넣으면 프리셋 시간이 한국어 수사로 바뀌어요. 예: <code>{분}분 뒤에 시작합니다.</code> → <code>오분 뒤에 시작합니다.</code></p>` +
      `<p class="announcement-preview" id="announcement-start-preview"></p>` +
      `<p class="field-error" id="announcement-start-error" role="alert" hidden></p>` +
      `</div>` +
      `<div class="ann-field">` +
      `<div class="ann-field__head"><label class="setting-label" for="announcement-finish">종료 문구</label><span class="char-count" id="announcement-finish-count">0/${MAX_ANNOUNCEMENT_LENGTH}</span></div>` +
      `<input class="seq-input" id="announcement-finish" type="text" maxlength="${MAX_ANNOUNCEMENT_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="announcement-finish-help announcement-finish-preview announcement-finish-error" />` +
      `<p class="field-help" id="announcement-finish-help"><code>{분}</code> 변수를 사용할 수 있고, 60자까지 입력할 수 있어요.</p>` +
      `<p class="announcement-preview" id="announcement-finish-preview"></p>` +
      `<p class="field-error" id="announcement-finish-error" role="alert" hidden></p>` +
      `</div>` +
      `<div class="settings-inline-actions announcement-editor__actions">` +
      `<button type="button" class="btn btn--outline btn--small" id="announcement-reset-btn">${icon("restart")}<span>기본 문구로</span></button>` +
      `<span class="settings-save-status" id="announcement-status" role="status"></span>` +
      `</div>` +
      `</div>` +
      `<div class="library-actions">` +
      `<button type="button" class="btn btn--outline" id="export-library-btn">${icon("download")}<span>JSON 내보내기</span></button>` +
      `<button type="button" class="btn btn--outline" id="import-library-btn">${icon("upload")}<span>JSON 가져오기</span></button>` +
      `<input type="file" id="import-library-input" accept=".json,application/json" hidden />` +
      `</div>` +
      `<p class="settings-message" id="library-message" role="status" hidden></p>` +
      `<p class="help-note">JSON에는 바꾼 문구와 내가 만든 수업 리듬만 담겨요. 파일은 이 기기에서만 만들어지고 서버로 전송되지 않아요.</p>` +
      `</section>` +

      // 05 App info
      `<section class="settings-section" aria-labelledby="settings-app-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">05</span><h2 id="settings-app-title">앱 정보</h2></div>` +
      `<dl class="app-info">` +
      `<div class="app-info__row"><dt>버전</dt><dd id="app-version">v${escapeHtml(APP_VERSION)}</dd></div>` +
      `<div class="app-info__row"><dt>배포 주소</dt><dd><a class="app-link" href="${escapeHtml(APP_URL)}" target="_blank" rel="noopener noreferrer">${escapeHtml(APP_URL)}</a></dd></div>` +
      `<div class="app-info__row"><dt>실행 형태</dt><dd id="app-mode">브라우저 탭</dd></div>` +
      `<div class="app-info__row"><dt>음성 안내</dt><dd id="app-voice-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>화면 자동 꺼짐 방지</dt><dd id="app-wake-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>전체 화면</dt><dd id="app-fullscreen-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>오프라인 저장</dt><dd id="app-offline-support">확인 중</dd></div>` +
      `</dl>` +
      `<div class="app-install">` +
      `<h3 class="app-install__title">홈 화면에 설치</h3>` +
      `<p class="app-install__help" id="install-help">브라우저 메뉴에서 ‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택하세요.</p>` +
      `<button type="button" class="btn btn--outline" id="install-app-btn" hidden>${icon("install")}<span>앱으로 설치</span></button>` +
      `</div>` +
      `<div class="settings-inline-actions app-info__actions">` +
      `<button type="button" class="btn btn--outline btn--small" id="settings-shortcuts-btn">${icon("help")}<span>키보드 단축키</span></button>` +
      `<button type="button" class="btn btn--outline btn--small" id="settings-update-log-btn">${icon("history")}<span>업데이트 내역</span></button>` +
      `</div>` +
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
          if (target.id === "announcement-start") {
            this.commitAnnouncementField("start");
            return;
          }
          if (target.id === "announcement-finish") {
            this.commitAnnouncementField("finish");
            return;
          }
          if (target.type === "range") {
            this.applyRange(target);
            return;
          }
          if (target.type === "file") {
            void this.handleImportFile(target);
            return;
          }
          if (target.type === "checkbox") {
            this.applyToggle(target);
          }
          return;
        }
        if (target instanceof HTMLSelectElement) {
          if (target.id === "set-preferredVoice") {
            this.app.updateSettings({
              preferredVoiceURI: target.value === "" ? null : target.value,
            });
            return;
          }
          if (target.id === "announcement-preset-select") {
            if (isBuiltInPresetId(target.value)) {
              this.selectedAnnouncementPreset = target.value;
              this.loadAnnouncementFields();
            }
            return;
          }
          this.applySelect(target);
        }
      },
      { signal },
    );

    root.addEventListener(
      "input",
      (event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement)) return;
        if (target.type === "range") {
          this.applyRange(target);
          return;
        }
        if (target.id === "announcement-start" || target.id === "announcement-finish") {
          this.onAnnouncementInput(target.id === "announcement-start" ? "start" : "finish");
        }
      },
      { signal },
    );

    this.q<HTMLButtonElement>("#preview-voice-btn").addEventListener(
      "click",
      () => this.app.previewSpeech(),
      { signal },
    );
    this.q<HTMLButtonElement>("#preview-chime-btn").addEventListener(
      "click",
      () => this.app.previewChime(),
      { signal },
    );
    this.q<HTMLButtonElement>("#preview-focus-btn").addEventListener(
      "click",
      () => this.app.previewFocusSound(),
      { signal },
    );

    this.q<HTMLButtonElement>("#announcement-reset-btn").addEventListener(
      "click",
      () => {
        this.app.resetAnnouncementOverride(this.selectedAnnouncementPreset);
        this.loadAnnouncementFields();
        this.setAnnouncementStatus("기본 문구로 되돌렸어요.");
      },
      { signal },
    );

    this.q<HTMLButtonElement>("#export-library-btn").addEventListener(
      "click",
      () => this.exportLibrary(),
      { signal },
    );
    this.q<HTMLButtonElement>("#import-library-btn").addEventListener(
      "click",
      () => this.q<HTMLInputElement>("#import-library-input").click(),
      { signal },
    );

    this.q<HTMLButtonElement>("#install-app-btn").addEventListener(
      "click",
      () => {
        void this.app.installApp();
      },
      { signal },
    );
    this.q<HTMLButtonElement>("#settings-shortcuts-btn").addEventListener(
      "click",
      (event) =>
        this.actions.openShortcutHelp(event.currentTarget as HTMLElement),
      { signal },
    );
    this.q<HTMLButtonElement>("#settings-update-log-btn").addEventListener(
      "click",
      (event) =>
        this.actions.openUpdateLog(event.currentTarget as HTMLElement),
      { signal },
    );

    root.querySelector("#settings-reset-btn")?.addEventListener(
      "click",
      (event) => {
        void this.requestReset(event.currentTarget as HTMLElement);
      },
      { signal },
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Standard controls                                                      */
  /* ---------------------------------------------------------------------- */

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
      case "examMode":
        this.app.updateSettings({ examMode: input.checked });
        break;
      case "fullscreenOnStart":
        this.app.updateSettings({ fullscreenOnStart: input.checked });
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
        this.app.updateSettings({
          voiceRate: Number(select.value) as Settings["voiceRate"],
        });
        break;
      case "chimePattern":
        this.app.updateSettings({
          chimePattern: select.value as Settings["chimePattern"],
        });
        break;
      case "focusSound":
        this.app.updateSettings({
          focusSound: select.value as Settings["focusSound"],
        });
        break;
      case "theme":
        this.app.updateSettings({ theme: select.value as Settings["theme"] });
        break;
      case "autoReturnSeconds":
        this.app.updateSettings({
          autoReturnSeconds: Number(select.value) as Settings["autoReturnSeconds"],
        });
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
    this.syncVoiceOptions(true);
  }

  /* ---------------------------------------------------------------------- */
  /* Voices & previews                                                      */
  /* ---------------------------------------------------------------------- */

  private syncVoiceOptions(force = false): void {
    const voices = this.app.speech.getKoreanVoices();
    const signature = voices
      .map((voice) => `${voice.voiceURI}|${voice.name}|${voice.localService === true}`)
      .join(";");
    const row = this.q("#voice-picker-row");
    const select = this.q<HTMLSelectElement>("#set-preferredVoice");

    if (force || signature !== this.voiceSignature) {
      this.voiceSignature = signature;
      const preferred = this.app.settings.preferredVoiceURI;
      select.innerHTML =
        `<option value="">자동 (기기에 저장된 음성 우선)</option>` +
        voices
          .map(
            (voice) =>
              `<option value="${escapeHtml(voice.voiceURI)}">${escapeHtml(voice.name)} · ${
                voice.localService === true ? "기기에 저장됨" : "온라인"
              }</option>`,
          )
          .join("");
      const exists =
        preferred != null && voices.some((voice) => voice.voiceURI === preferred);
      select.value = exists && preferred ? preferred : "";
      row.hidden = voices.length === 0;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Announcement editor                                                    */
  /* ---------------------------------------------------------------------- */

  private getAnnouncementInput(field: AnnouncementField): HTMLInputElement {
    return this.q<HTMLInputElement>(
      field === "start" ? "#announcement-start" : "#announcement-finish",
    );
  }

  private getAnnouncementError(field: AnnouncementField): HTMLElement {
    return this.q(
      field === "start" ? "#announcement-start-error" : "#announcement-finish-error",
    );
  }

  private setAnnouncementStatus(text: string): void {
    this.q("#announcement-status").textContent = text;
  }

  private clearAnnouncementError(field: AnnouncementField): void {
    const input = this.getAnnouncementInput(field);
    const error = this.getAnnouncementError(field);
    error.hidden = true;
    error.textContent = "";
    input.removeAttribute("aria-invalid");
  }

  private loadAnnouncementFields(): void {
    const select = this.q<HTMLSelectElement>("#announcement-preset-select");
    select.value = this.selectedAnnouncementPreset;
    for (const field of ["start", "finish"] as const) {
      const input = this.getAnnouncementInput(field);
      input.value = getEffectiveAnnouncementTemplate(
        this.selectedAnnouncementPreset,
        field,
        this.app.announcements,
      );
      this.clearAnnouncementError(field);
      this.updateAnnouncementMeta(field);
    }
    this.setAnnouncementStatus("");
  }

  private onAnnouncementInput(field: AnnouncementField): void {
    this.clearAnnouncementError(field);
    this.updateAnnouncementMeta(field);
    this.setAnnouncementStatus("");
  }

  private updateAnnouncementMeta(field: AnnouncementField): void {
    const preset = getBuiltInPreset(this.selectedAnnouncementPreset);
    const input = this.getAnnouncementInput(field);
    const count = this.q(
      field === "start" ? "#announcement-start-count" : "#announcement-finish-count",
    );
    const preview = this.q(
      field === "start" ? "#announcement-start-preview" : "#announcement-finish-preview",
    );
    count.textContent = `${input.value.length}/${MAX_ANNOUNCEMENT_LENGTH}`;
    const template = input.value.trim() || preset.announcements[field];
    const resolved = fillAnnouncement(template, preset.minutes);
    preview.textContent = `미리보기: “${resolved}”`;
  }

  private commitAnnouncementField(field: AnnouncementField): void {
    const presetId = this.selectedAnnouncementPreset;
    const preset = getBuiltInPreset(presetId);
    const input = this.getAnnouncementInput(field);
    const errorEl = this.getAnnouncementError(field);
    const trimmed = input.value.trim();

    if (trimmed.length < 1) {
      errorEl.textContent =
        "문구를 입력해 주세요. 기본 문구로 되돌리려면 ‘기본 문구로’를 누르세요.";
      errorEl.hidden = false;
      input.setAttribute("aria-invalid", "true");
      return;
    }
    if (trimmed.length > MAX_ANNOUNCEMENT_LENGTH) {
      errorEl.textContent = `문구는 ${MAX_ANNOUNCEMENT_LENGTH}자까지 입력할 수 있어요.`;
      errorEl.hidden = false;
      input.setAttribute("aria-invalid", "true");
      return;
    }

    this.clearAnnouncementError(field);
    const currentTemplate = getEffectiveAnnouncementTemplate(
      presetId,
      field,
      this.app.announcements,
    );
    if (trimmed === currentTemplate && input.value === trimmed) {
      return;
    }

    const defaultTemplate = preset.announcements[field];
    const valueToSave = trimmed === defaultTemplate ? null : trimmed;
    const saved = this.app.setAnnouncementField(presetId, field, valueToSave);
    if (!saved) {
      errorEl.textContent = "문구를 저장하지 못했어요. 다시 확인해 주세요.";
      errorEl.hidden = false;
      input.setAttribute("aria-invalid", "true");
      return;
    }

    if (input.value !== trimmed) input.value = trimmed;
    this.updateAnnouncementMeta(field);
    this.setAnnouncementStatus(
      valueToSave === null || valueToSave === defaultTemplate
        ? "기본 문구를 쓰고 있어요."
        : "저장됨",
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Library export / import                                                */
  /* ---------------------------------------------------------------------- */

  private exportLibrary(): void {
    const { filename, content } = this.app.createLibraryExport();
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.setLibraryMessage("JSON 파일을 내려받았어요.", false);
  }

  private setLibraryMessage(message: string, isError: boolean): void {
    const element = this.q("#library-message");
    element.textContent = message;
    element.hidden = message.length === 0;
    element.classList.toggle("settings-message--error", isError);
  }

  private async handleImportFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0] ?? null;
    input.value = "";
    if (!file) return;

    this.setLibraryMessage("", false);
    if (file.size > MAX_LIBRARY_FILE_BYTES) {
      this.setLibraryMessage(LIBRARY_IMPORT_ERROR_MESSAGES.size, true);
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      this.setLibraryMessage(LIBRARY_IMPORT_ERROR_MESSAGES.json, true);
      return;
    }

    const result = this.app.previewLibraryImport(text);
    if (!result.ok) {
      this.setLibraryMessage(result.message, true);
      return;
    }

    const parts: string[] = [];
    if (result.importedAnnouncementCount > 0) {
      parts.push(`문구 ${result.importedAnnouncementCount}개`);
    }
    if (result.importedSequenceCount > 0) {
      parts.push(`수업 리듬 ${result.importedSequenceCount}개`);
    }
    const confirmed = await this.confirmDialog.open(
      {
        title: "가져올까요?",
        message: `${parts.join(", ")}를 가져옵니다. 같은 문구는 덮어쓰고, 같은 ID의 수업 리듬은 바꿔요.`,
        confirmLabel: "가져오기",
        cancelLabel: "취소",
        tone: "primary",
      },
      this.q<HTMLButtonElement>("#import-library-btn"),
    );
    if (!confirmed) return;

    this.app.applyLibraryImport(result);
    this.loadAnnouncementFields();
    this.setAnnouncementStatus("가져온 문구를 반영했어요.");
    this.setLibraryMessage("가져왔어요.", false);
  }

  /* ---------------------------------------------------------------------- */
  /* App info                                                               */
  /* ---------------------------------------------------------------------- */

  private syncAppInfo(): void {
    const app = this.app;
    const voices = app.speech.getKoreanVoices();
    const voiceText =
      app.voiceStatus === "unavailable"
        ? "사용 불가"
        : app.voiceStatus === "checking"
          ? "확인 중"
          : `사용 가능 (한국어 음성 ${voices.length}개)`;
    this.q("#app-voice-support").textContent = voiceText;
    this.q("#app-mode").textContent = app.isStandalone ? "설치된 앱" : "브라우저 탭";
    this.q("#app-wake-support").textContent = app.wakeLockSupported
      ? "지원됨"
      : "지원되지 않음";
    this.q("#app-fullscreen-support").textContent = app.fullscreenSupported
      ? "지원됨"
      : "지원되지 않음";
    this.q("#app-offline-support").textContent = app.offlineSupported
      ? "지원됨"
      : "지원되지 않음";

    const installButton = this.q<HTMLButtonElement>("#install-app-btn");
    const installHelp = this.q("#install-help");
    installButton.hidden = !app.canInstall;
    if (app.isStandalone) {
      installHelp.textContent = "이미 홈 화면 앱으로 실행 중이에요.";
    } else if (app.canInstall) {
      installHelp.textContent =
        "앱으로 설치하면 홈 화면에서 바로 열 수 있고 오프라인에서도 동작해요.";
    } else {
      installHelp.textContent =
        "브라우저 메뉴에서 ‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택하세요.";
    }
  }

  private syncVoiceWarnings(): void {
    const unavailable = this.app.voiceStatus === "unavailable";
    this.container
      .querySelectorAll<HTMLElement>("[data-voice-warning]")
      .forEach((warning) => {
        warning.hidden = !unavailable;
      });
  }

  private async requestReset(opener?: HTMLElement): Promise<void> {
    const confirmed = await this.confirmDialog.open(
      {
        title: "설정을 처음 값으로 되돌릴까요?",
        message:
          "음성, 소리, 화면 설정이 기본값으로 돌아가요. 편집한 문구와 수업 리듬은 그대로 남아요.",
        confirmLabel: "되돌리기",
        cancelLabel: "취소",
        tone: "danger",
      },
      opener,
    );
    if (!confirmed) return;
    this.app.resetSettings();
    this.refreshFromSettings();
    this.syncAppInfo();
  }
}
