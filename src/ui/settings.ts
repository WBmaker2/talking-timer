import type { TalkingTimerApp } from "../app/store";
import { APP_URL, APP_VERSION } from "../app/version";
import {
  LIBRARY_IMPORT_ERROR_MESSAGES,
  MAX_LIBRARY_FILE_BYTES,
  formatImportSummary,
  getEffectiveAnnouncementTemplate,
} from "../domain/library";
import {
  MAX_EXTRA_MILESTONES,
  defaultMilestoneText,
  formatMilestoneOffset,
} from "../domain/milestones";
import {
  BUILT_IN_PRESETS,
  MAX_ANNOUNCEMENT_LENGTH,
  fillAnnouncement,
  getBuiltInPreset,
  getDefaultAnnouncementTemplate,
  isPresetId,
} from "../domain/presets";
import { MAX_USER_PRESETS } from "../domain/user-presets";
import type {
  AnnouncementField,
  PresetId,
  Settings,
  UserPreset,
} from "../domain/types";
import type { ConfirmDialog } from "./confirm-dialog";
import { escapeHtml } from "./html";
import { icon } from "./icons";
import { VOICE_UNAVAILABLE_TEXT, voiceNoticeMarkup } from "./partials";
import { PresetEditorDialog } from "./preset-editor";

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

const DISPLAY_SIZE_OPTIONS: readonly Option[] = [
  { value: "normal", label: "기본" },
  { value: "large", label: "크게 (숫자·자막)" },
];

const SEQUENCE_TRANSITION_OPTIONS: readonly Option[] = [
  { value: "0", label: "수동 (직접 시작)" },
  { value: "3", label: "3초 (기본)" },
  { value: "5", label: "5초" },
  { value: "10", label: "10초" },
];

interface AnnouncementFieldConfig {
  field: AnnouncementField;
  label: string;
  helpHtml: string;
}

const ANNOUNCEMENT_FIELDS: readonly AnnouncementFieldConfig[] = [
  {
    field: "start",
    label: "시작 문구",
    helpHtml:
      "비워 둘 수 없어요. <code>{분}</code>을 넣으면 프리셋 시간이 한국어 수사로 바뀌어요. 예: <code>{분}분 뒤에 시작합니다.</code> → <code>오분 뒤에 시작합니다.</code>",
  },
  {
    field: "min5",
    label: "5분 전 문구",
    helpHtml: "전체 시간이 8분을 넘을 때만 안내해요. <code>{분}</code> 변수를 쓸 수 있어요.",
  },
  {
    field: "min1",
    label: "1분 전 문구",
    helpHtml: "전체 시간이 1분 30초를 넘을 때만 안내해요. <code>{분}</code> 변수를 쓸 수 있어요.",
  },
  {
    field: "sec10",
    label: "10초 전 문구",
    helpHtml: "설정에서 10초 전 안내를 켰을 때만 안내해요. <code>{분}</code> 변수를 쓸 수 있어요.",
  },
  {
    field: "finish",
    label: "종료 문구",
    helpHtml: "<code>{분}</code> 변수를 사용할 수 있고, 60자까지 입력할 수 있어요.",
  },
];

const RANGE_KEYS = ["focusVolume", "speechVolume", "chimeVolume"] as const;
type RangeKey = (typeof RANGE_KEYS)[number];

function fieldFromInputId(id: string): AnnouncementField | null {
  const match = /^announcement-(start|min5|min1|sec10|finish)$/.exec(id);
  return match ? (match[1] as AnnouncementField) : null;
}

function announcementFieldMarkup(config: AnnouncementFieldConfig): string {
  const { field, label, helpHtml } = config;
  const id = `announcement-${field}`;
  return (
    `<div class="ann-field">` +
    `<div class="ann-field__head"><label class="setting-label" for="${id}">${label}</label><span class="char-count" id="${id}-count">0/${MAX_ANNOUNCEMENT_LENGTH}</span></div>` +
    `<input class="seq-input" id="${id}" type="text" maxlength="${MAX_ANNOUNCEMENT_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="${id}-help ${id}-preview ${id}-error" />` +
    `<p class="field-help" id="${id}-help">${helpHtml}</p>` +
    `<p class="announcement-preview" id="${id}-preview"></p>` +
    `<p class="field-error" id="${id}-error" role="alert" hidden></p>` +
    `</div>`
  );
}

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
  key: RangeKey,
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
  private readonly presetEditor = new PresetEditorDialog();

  private selectedAnnouncementPreset: PresetId = "presentation3";
  private voiceSignature = "";
  private settingsSignature = "";
  private presetSignature = "";
  private milestoneSignature = "";
  private shareLink = "";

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
    this.renderPresetsList();
    this.renderMilestones();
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
        this.syncFromState();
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
      rangeRow("speechVolume", "음성 볼륨", "안내 음성의 크기를 조절해요. 기기 볼륨과 함께 적용돼요.", s.speechVolume) +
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
      rangeRow("chimeVolume", "차임 볼륨", "종료 차임의 크기를 조절해요.", s.chimeVolume) +
      `<div class="settings-inline-actions">${previewButton("preview-chime-btn", "차임 미리 듣기", "volume")}</div>` +
      selectRow("focusSound", "집중 소리", "타이머가 실행되는 동안에만 들려요. 기본은 무음이에요.", FOCUS_SOUND_OPTIONS, s.focusSound) +
      rangeRow("focusVolume", "집중 소리 볼륨", "0%는 소리가 나지 않고 100%는 가장 크게 들려요. 음성 안내가 나가는 동안에는 잠시 작아져요.", s.focusVolume) +
      `<div class="settings-inline-actions">${previewButton("preview-focus-btn", "집중 소리 미리 듣기", "waves")}</div>` +
      `<p class="help-note">미리 듣기는 소리를 확인하기 위한 버튼이며, 시험 모드에서도 직접 누르면 들을 수 있어요. 집중 소리 미리 듣기는 4초 동안 재생돼요.</p>` +
      `</section>` +

      // 03 Screen & accessibility
      `<section class="settings-section" aria-labelledby="settings-screen-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">03</span><h2 id="settings-screen-title">화면과 접근성</h2></div>` +
      selectRow("theme", "화면 테마", "밝게, 어둡게, 고대비, 칠판 중에서 골라요.", THEME_OPTIONS, s.theme) +
      toggleRow("followSystemTheme", "시스템 테마 따르기", "기기의 밝게/어둡게 설정에 맞춰 화면 테마를 자동으로 바꿔요. 위에서 고른 테마는 이 옵션을 끄면 적용돼요.", s.followSystemTheme) +
      selectRow("displaySize", "글자 크기", "타이머 숫자와 자막을 더 크게 볼 수 있어요.", DISPLAY_SIZE_OPTIONS, s.displaySize) +
      toggleRow("reducedMotion", "모션 줄이기", "진행 막대와 배너 움직임을 최소화해요. 기기의 ‘동작 줄이기’ 설정도 함께 반영돼요.", s.reducedMotion) +
      toggleRow("examMode", "시험 모드", "음성·차임·집중 소리를 모두 끄고 큰 숫자와 자막만으로 진행해요. 시험 중 실수로 소리가 켜지지 않아요.", s.examMode) +
      toggleRow("fullscreenOnStart", "시작할 때 전체 화면", "타이머나 수업 리듬을 시작할 때 전체 화면으로 전환해요. 지원하지 않는 브라우저에서는 동작하지 않아요.", s.fullscreenOnStart) +
      selectRow("autoReturnSeconds", "종료 후 자동 홈 복귀", "타이머나 수업 리듬이 완전히 끝난 뒤 정해진 시간이 지나면 홈으로 돌아가요.", AUTO_RETURN_OPTIONS, String(s.autoReturnSeconds)) +
      selectRow("sequenceTransitionSeconds", "수업 리듬 다음 단계 대기", "단계가 끝난 뒤 다음 단계를 자동으로 시작하기까지 기다리는 시간이에요. ‘수동’은 ‘바로 시작’을 누를 때까지 기다려요.", SEQUENCE_TRANSITION_OPTIONS, String(s.sequenceTransitionSeconds)) +
      toggleRow("notifyOnFinish", "백그라운드 종료 알림", "탭이 숨겨진 동안 타이머가 끝나면 브라우저 알림으로 알려줘요. 켤 때 알림 권한을 물어봐요.", s.notifyOnFinish) +
      toggleRow(
        "wakeLock",
        "화면 자동 꺼짐 방지",
        wakeDescription,
        s.wakeLock,
        wakeSupported ? "" : "setting-desc--warning",
      ) +
      `</section>` +

      // 04 User presets
      `<section class="settings-section" aria-labelledby="settings-presets-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">04</span><h2 id="settings-presets-title">나만의 프리셋</h2></div>` +
      `<p class="setting-desc" id="desc-user-presets">자주 쓰는 시간을 이름과 함께 저장해 홈 화면 타일로 바로 시작해요. 문구는 ‘문구와 공유’의 사용자 지정 문구를 함께 써요.</p>` +
      `<div class="preset-manager">` +
      `<div class="preset-manager__head">` +
      `<button type="button" class="btn btn--outline btn--small" id="new-preset-btn">${icon("plus")}<span>새 프리셋 만들기</span></button>` +
      `<p class="preset-manager__count" id="user-preset-count">내 프리셋 0/${MAX_USER_PRESETS}</p>` +
      `</div>` +
      `<ul class="preset-manager__list" id="user-preset-list" aria-describedby="desc-user-presets"></ul>` +
      `<p class="seq-empty" id="user-preset-empty">아직 만든 프리셋이 없어요. ‘새 프리셋 만들기’로 첫 프리셋을 추가해 보세요.</p>` +
      `</div>` +
      `</section>` +

      // 05 Announcements & sharing
      `<section class="settings-section" aria-labelledby="settings-share-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">05</span><h2 id="settings-share-title">문구와 공유</h2></div>` +
      `<div class="setting-row">` +
      `<div class="setting-copy"><label class="setting-label" for="announcement-preset-select">편집할 프리셋</label>` +
      `<p class="setting-desc" id="desc-announcement-preset">기본 프리셋 5종과 사용자 지정 타이머의 시작·5분 전·1분 전·10초 전·종료 문구를 바꿀 수 있어요.</p></div>` +
      `<div class="setting-control"><span class="select-wrap"><select id="announcement-preset-select" aria-describedby="desc-announcement-preset">${BUILT_IN_PRESETS.map(
        (preset) =>
          `<option value="${preset.id}">${escapeHtml(preset.label)}</option>`,
      ).join("")}<option value="custom">사용자 지정 (내 프리셋 공용)</option></select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `</div>` +
      `<div class="announcement-editor">` +
      ANNOUNCEMENT_FIELDS.map(announcementFieldMarkup).join("") +
      `<div class="settings-inline-actions announcement-editor__actions">` +
      `<button type="button" class="btn btn--outline btn--small" id="announcement-reset-btn">${icon("restart")}<span>기본 문구로</span></button>` +
      `<span class="settings-save-status" id="announcement-status" role="status"></span>` +
      `</div>` +
      `</div>` +
      `<div class="milestone-block">` +
      `<h3 class="settings-subtitle" id="milestone-title">추가 알림 시점</h3>` +
      `<p class="setting-desc" id="milestone-desc">정해 둔 남은 시간이 되면 문구를 안내해요. 최대 ${MAX_EXTRA_MILESTONES}개까지 추가할 수 있어요.</p>` +
      `<ul class="milestone-list" id="milestone-list"></ul>` +
      `<p class="seq-empty" id="milestone-empty">아직 추가한 알림 시점이 없어요.</p>` +
      `<div class="milestone-add-row">` +
      `<div class="seq-field seq-field--inline"><label class="seq-field__label" for="milestone-amount">남은 시간</label>` +
      `<input class="seq-input seq-input--number" id="milestone-amount" type="number" inputmode="numeric" min="1" max="60" step="1" value="3" aria-describedby="milestone-error" /></div>` +
      `<div class="seq-field seq-field--inline"><label class="seq-field__label" for="milestone-unit">단위</label>` +
      `<span class="select-wrap"><select id="milestone-unit"><option value="min">분 전</option><option value="sec">초 전</option></select>${icon("chevronDown", "select-arrow")}</span></div>` +
      `<div class="seq-field milestone-add-row__text"><label class="seq-field__label" for="milestone-text">안내 문구 (비우면 기본 문구)</label>` +
      `<input class="seq-input" id="milestone-text" type="text" maxlength="${MAX_ANNOUNCEMENT_LENGTH}" autocomplete="off" placeholder="예: 3분 남았습니다. 마무리하세요." /></div>` +
      `<button type="button" class="btn btn--outline btn--small" id="milestone-add-btn">${icon("plus")}<span>알림 시점 추가</span></button>` +
      `</div>` +
      `<p class="field-error" id="milestone-error" role="alert" hidden></p>` +
      `</div>` +
      `<div class="library-actions">` +
      `<button type="button" class="btn btn--outline" id="export-library-btn">${icon("download")}<span>JSON 내보내기</span></button>` +
      `<button type="button" class="btn btn--outline" id="import-library-btn">${icon("upload")}<span>JSON 가져오기</span></button>` +
      `<button type="button" class="btn btn--outline" id="share-link-btn">${icon("link")}<span>공유 링크 만들기</span></button>` +
      `<input type="file" id="import-library-input" accept=".json,application/json" hidden />` +
      `</div>` +
      `<div class="share-link-row" id="share-link-row" hidden>` +
      `<label class="sr-only" for="share-link-output">공유 링크</label>` +
      `<input class="seq-input" id="share-link-output" type="text" readonly />` +
      `<button type="button" class="btn btn--outline btn--small" id="copy-share-link-btn">${icon("copy")}<span>복사</span></button>` +
      `</div>` +
      `<p class="settings-message" id="library-message" role="status" hidden></p>` +
      `<p class="help-note">JSON에는 설정, 바꾼 문구, 나만의 프리셋, 추가 알림 시점, 내가 만든 수업 리듬이 담겨요. 공유 링크에는 설정을 뺀 나머지가 담기며, 링크의 내용은 주소에만 들어가 서버로 전송되지 않아요.</p>` +
      `</section>` +

      // 06 App info
      `<section class="settings-section" aria-labelledby="settings-app-title">` +
      `<div class="settings-section__head"><span class="section-index" aria-hidden="true">06</span><h2 id="settings-app-title">앱 정보</h2></div>` +
      `<dl class="app-info">` +
      `<div class="app-info__row"><dt>버전</dt><dd id="app-version">v${escapeHtml(APP_VERSION)}</dd></div>` +
      `<div class="app-info__row"><dt>배포 주소</dt><dd><a class="app-link" href="${escapeHtml(APP_URL)}" target="_blank" rel="noopener noreferrer">${escapeHtml(APP_URL)}</a></dd></div>` +
      `<div class="app-info__row"><dt>실행 형태</dt><dd id="app-mode">브라우저 탭</dd></div>` +
      `<div class="app-info__row"><dt>음성 안내</dt><dd id="app-voice-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>화면 자동 꺼짐 방지</dt><dd id="app-wake-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>전체 화면</dt><dd id="app-fullscreen-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>오프라인 저장</dt><dd id="app-offline-support">확인 중</dd></div>` +
      `<div class="app-info__row"><dt>브라우저 알림</dt><dd id="app-notify-support">확인 중</dd></div>` +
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
          const announcementField = fieldFromInputId(target.id);
          if (announcementField) {
            this.commitAnnouncementField(announcementField);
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
          if (target.id === "set-notifyOnFinish") {
            void this.applyNotifyToggle(target);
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
            if (isPresetId(target.value)) {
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
        const announcementField = fieldFromInputId(target.id);
        if (announcementField) {
          this.onAnnouncementInput(announcementField);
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

    this.q<HTMLButtonElement>("#new-preset-btn").addEventListener(
      "click",
      (event) => {
        void this.openPresetEditor("create", null, event.currentTarget as HTMLElement);
      },
      { signal },
    );
    this.q<HTMLElement>("#user-preset-list").addEventListener(
      "click",
      (event) => {
        const target = event.target as Element | null;
        const button = target?.closest<HTMLButtonElement>("[data-preset-action]");
        const row = button?.closest<HTMLElement>("[data-user-preset-row]");
        const id = row?.dataset.userPresetRow;
        if (!button || !row || !id) return;
        const action = button.dataset.presetAction;
        const preset = this.app.userPresets.find((item) => item.id === id);
        if (!preset) return;
        if (action === "up") {
          this.app.moveUserPreset(id, -1);
          this.renderPresetsList();
          this.focusPresetAction(id, "up");
        } else if (action === "down") {
          this.app.moveUserPreset(id, 1);
          this.renderPresetsList();
          this.focusPresetAction(id, "down");
        } else if (action === "edit") {
          void this.openPresetEditor("edit", preset, button);
        } else if (action === "remove") {
          void this.confirmDeletePreset(preset, button);
        }
      },
      { signal },
    );

    this.q<HTMLButtonElement>("#milestone-add-btn").addEventListener(
      "click",
      () => this.addMilestoneFromForm(),
      { signal },
    );
    this.q<HTMLElement>("#milestone-list").addEventListener(
      "click",
      (event) => {
        const target = event.target as Element | null;
        const button = target?.closest<HTMLButtonElement>("[data-milestone-remove]");
        const id = button?.dataset.milestoneRemove;
        if (!id) return;
        this.app.removeExtraMilestone(id);
        this.renderMilestones();
        this.q<HTMLButtonElement>("#milestone-add-btn").focus();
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
    this.q<HTMLButtonElement>("#share-link-btn").addEventListener(
      "click",
      () => this.createShareLinkUi(),
      { signal },
    );
    this.q<HTMLButtonElement>("#copy-share-link-btn").addEventListener(
      "click",
      () => {
        void this.copyShareLink();
      },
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
      case "followSystemTheme":
        this.app.updateSettings({ followSystemTheme: input.checked });
        break;
      case "wakeLock":
        this.app.updateSettings({ wakeLock: input.checked });
        break;
      default:
        return;
    }
    this.syncToggleLabels();
  }

  private async applyNotifyToggle(input: HTMLInputElement): Promise<void> {
    if (!input.checked) {
      this.app.updateSettings({ notifyOnFinish: false });
      this.syncToggleLabels();
      return;
    }
    const ok = await this.app.enableFinishNotification();
    if (!ok) {
      input.checked = false;
    } else {
      input.checked = true;
    }
    this.syncToggleLabels();
    this.syncAppInfo();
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
      case "displaySize":
        this.app.updateSettings({
          displaySize: select.value as Settings["displaySize"],
        });
        break;
      case "autoReturnSeconds":
        this.app.updateSettings({
          autoReturnSeconds: Number(select.value) as Settings["autoReturnSeconds"],
        });
        break;
      case "sequenceTransitionSeconds":
        this.app.updateSettings({
          sequenceTransitionSeconds: Number(
            select.value,
          ) as Settings["sequenceTransitionSeconds"],
        });
        break;
      default:
        break;
    }
  }

  private applyRange(input: HTMLInputElement): void {
    const key = input.dataset.setting as RangeKey | undefined;
    if (!key || !(RANGE_KEYS as readonly string[]).includes(key)) return;
    const raw = Number(input.value);
    const value = Number.isFinite(raw)
      ? Math.min(100, Math.max(0, Math.round(raw)))
      : 0;
    const output = this.container.querySelector<HTMLOutputElement>(
      `#output-${key}`,
    );
    if (output) output.textContent = `${value}%`;
    input.setAttribute("aria-valuetext", `${value}퍼센트`);
    if (value !== this.app.settings[key]) {
      this.app.updateSettings({ [key]: value } as Partial<Settings>);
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
    this.settingsSignature = JSON.stringify(s);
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
    for (const key of RANGE_KEYS) {
      const range = this.container.querySelector<HTMLInputElement>(`#set-${key}`);
      const output = this.container.querySelector<HTMLOutputElement>(`#output-${key}`);
      if (range) {
        range.value = String(s[key]);
        range.setAttribute("aria-valuetext", `${s[key]}퍼센트`);
      }
      if (output) output.textContent = `${s[key]}%`;
    }
    this.syncToggleLabels();
    this.syncVoiceOptions(true);
  }

  private syncFromState(): void {
    const settingsJson = JSON.stringify(this.app.settings);
    if (settingsJson !== this.settingsSignature) {
      this.refreshFromSettings();
    }
    const presetJson = JSON.stringify(this.app.userPresets);
    if (presetJson !== this.presetSignature) {
      this.renderPresetsList();
    }
    const milestoneJson = JSON.stringify(this.app.extraMilestones);
    if (milestoneJson !== this.milestoneSignature) {
      this.renderMilestones();
    }
  }

  /* ---------------------------------------------------------------------- */
  /* User presets                                                           */
  /* ---------------------------------------------------------------------- */

  private renderPresetsList(): void {
    this.presetSignature = JSON.stringify(this.app.userPresets);
    const list = this.q<HTMLElement>("#user-preset-list");
    const empty = this.q<HTMLElement>("#user-preset-empty");
    const count = this.q<HTMLElement>("#user-preset-count");
    const presets = this.app.userPresets;
    count.textContent = `내 프리셋 ${presets.length}/${MAX_USER_PRESETS}`;
    empty.hidden = presets.length > 0;
    list.innerHTML = presets
      .map((preset, index) => {
        const label = escapeHtml(preset.label);
        const kindLabel = preset.kind === "break" ? "휴식" : "집중";
        return (
          `<li class="preset-row" data-user-preset-row="${escapeHtml(preset.id)}">` +
          `<span class="preset-row__copy"><strong class="preset-row__label">${label}</strong>` +
          `<span class="preset-row__meta">${preset.minutes}분 · ${kindLabel}</span></span>` +
          `<span class="preset-row__actions">` +
          `<button type="button" class="btn btn--icon btn--small" data-preset-action="up" aria-label="${label} 위로 이동"${index === 0 ? " hidden" : ""}>${icon("arrowUp")}</button>` +
          `<button type="button" class="btn btn--icon btn--small" data-preset-action="down" aria-label="${label} 아래로 이동"${index === presets.length - 1 ? " hidden" : ""}>${icon("arrowDown")}</button>` +
          `<button type="button" class="btn btn--icon btn--small" data-preset-action="edit" aria-label="${label} 편집">${icon("edit")}</button>` +
          `<button type="button" class="btn btn--icon btn--small" data-preset-action="remove" aria-label="${label} 삭제">${icon("trash")}</button>` +
          `</span></li>`
        );
      })
      .join("");
  }

  private focusPresetAction(id: string, action: "up" | "down" | "edit" | "remove"): void {
    const row = this.container.querySelector<HTMLElement>(
      `[data-user-preset-row="${CSS.escape(id)}"]`,
    );
    if (!row) return;
    const order: readonly string[] =
      action === "up" ? ["up", "down", "edit", "remove"] : [action, "up", "down", "edit", "remove"];
    for (const name of order) {
      const button = row.querySelector<HTMLButtonElement>(
        `[data-preset-action="${name}"]:not([hidden])`,
      );
      if (button) {
        button.focus();
        return;
      }
    }
  }

  private async openPresetEditor(
    mode: "create" | "edit",
    preset: UserPreset | null,
    opener?: HTMLElement,
  ): Promise<void> {
    const result = await this.presetEditor.open(
      { mode, ...(preset ? { preset } : {}) },
      opener,
    );
    if (!result) return;
    const saved = this.app.saveUserPreset(result);
    if (!saved) return;
    this.renderPresetsList();
    this.focusPresetAction(saved.id, "edit");
  }

  private async confirmDeletePreset(
    preset: UserPreset,
    opener?: HTMLElement,
  ): Promise<void> {
    const confirmed = await this.confirmDialog.open(
      {
        title: "프리셋을 삭제할까요?",
        message: `“${preset.label}” 프리셋을 삭제합니다. 홈 화면 타일도 사라져요.`,
        confirmLabel: "삭제",
        cancelLabel: "취소",
        tone: "danger",
      },
      opener,
    );
    if (!confirmed) return;
    this.app.deleteUserPreset(preset.id);
    this.renderPresetsList();
    this.q<HTMLButtonElement>("#new-preset-btn").focus();
  }

  /* ---------------------------------------------------------------------- */
  /* Extra milestones                                                       */
  /* ---------------------------------------------------------------------- */

  private renderMilestones(): void {
    this.milestoneSignature = JSON.stringify(this.app.extraMilestones);
    const list = this.q<HTMLElement>("#milestone-list");
    const empty = this.q<HTMLElement>("#milestone-empty");
    const milestones = this.app.extraMilestones;
    empty.hidden = milestones.length > 0;
    list.innerHTML = milestones
      .map((milestone) => {
        const offset = formatMilestoneOffset(milestone.secondsBeforeEnd);
        return (
          `<li class="milestone-row" data-milestone-id="${escapeHtml(milestone.id)}">` +
          `<span class="milestone-row__copy"><strong class="milestone-row__offset">${escapeHtml(offset)}</strong>` +
          `<span class="milestone-row__text">${escapeHtml(milestone.text)}</span></span>` +
          `<button type="button" class="btn btn--icon btn--small" data-milestone-remove="${escapeHtml(milestone.id)}" aria-label="${escapeHtml(offset)} 알림 삭제">${icon("trash")}</button>` +
          `</li>`
        );
      })
      .join("");
  }

  private setMilestoneError(message: string): void {
    const error = this.q<HTMLElement>("#milestone-error");
    error.textContent = message;
    error.hidden = message.length === 0;
  }

  private addMilestoneFromForm(): void {
    this.setMilestoneError("");
    const amountInput = this.q<HTMLInputElement>("#milestone-amount");
    const unitSelect = this.q<HTMLSelectElement>("#milestone-unit");
    const textInput = this.q<HTMLInputElement>("#milestone-text");

    if (this.app.extraMilestones.length >= MAX_EXTRA_MILESTONES) {
      this.setMilestoneError(
        `추가 알림 시점은 최대 ${MAX_EXTRA_MILESTONES}개까지 저장할 수 있어요.`,
      );
      return;
    }

    const amount = Number(amountInput.value.trim());
    const unit = unitSelect.value === "sec" ? "sec" : "min";
    const seconds = unit === "min" ? amount * 60 : amount;
    if (
      amountInput.value.trim() === "" ||
      !Number.isInteger(amount) ||
      !Number.isInteger(seconds) ||
      seconds < 5 ||
      seconds > 3600
    ) {
      amountInput.setAttribute("aria-invalid", "true");
      this.setMilestoneError("알림 시점은 5초에서 60분 사이로 정해 주세요.");
      amountInput.focus();
      return;
    }
    amountInput.removeAttribute("aria-invalid");

    const text = textInput.value.trim() || defaultMilestoneText(seconds);
    if (text.length > MAX_ANNOUNCEMENT_LENGTH) {
      textInput.setAttribute("aria-invalid", "true");
      this.setMilestoneError("안내 문구는 60자까지 입력할 수 있어요.");
      textInput.focus();
      return;
    }

    const added = this.app.addExtraMilestone({ secondsBeforeEnd: seconds, text });
    if (!added) {
      this.setMilestoneError(
        `추가 알림 시점은 최대 ${MAX_EXTRA_MILESTONES}개까지 저장할 수 있어요.`,
      );
      return;
    }
    textInput.value = "";
    textInput.removeAttribute("aria-invalid");
    textInput.focus();
    this.renderMilestones();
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
    return this.q<HTMLInputElement>(`#announcement-${field}`);
  }

  private getAnnouncementError(field: AnnouncementField): HTMLElement {
    return this.q(`#announcement-${field}-error`);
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

  private previewMinutes(): number {
    return this.selectedAnnouncementPreset === "custom"
      ? this.app.settings.customMinutes
      : getBuiltInPreset(this.selectedAnnouncementPreset).minutes;
  }

  private loadAnnouncementFields(): void {
    const select = this.q<HTMLSelectElement>("#announcement-preset-select");
    select.value = this.selectedAnnouncementPreset;
    for (const { field } of ANNOUNCEMENT_FIELDS) {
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
    const input = this.getAnnouncementInput(field);
    const count = this.q(`#announcement-${field}-count`);
    const preview = this.q(`#announcement-${field}-preview`);
    count.textContent = `${input.value.length}/${MAX_ANNOUNCEMENT_LENGTH}`;
    const template =
      input.value.trim() ||
      getDefaultAnnouncementTemplate(this.selectedAnnouncementPreset, field);
    const resolved = fillAnnouncement(template, this.previewMinutes());
    preview.textContent = `미리보기: “${resolved}”`;
  }

  private commitAnnouncementField(field: AnnouncementField): void {
    const presetId = this.selectedAnnouncementPreset;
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

    const defaultTemplate = getDefaultAnnouncementTemplate(presetId, field);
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
  /* Library export / import / share                                        */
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

  private createShareLinkUi(): void {
    const link = this.app.createShareLink();
    this.shareLink = link;
    const row = this.q<HTMLElement>("#share-link-row");
    const output = this.q<HTMLInputElement>("#share-link-output");
    output.value = link;
    row.hidden = false;
    if (link.length > 4000) {
      this.setLibraryMessage(
        "공유 링크가 길어 일부 앱에서 잘릴 수 있어요. 큰 자료는 JSON 내보내기를 권장해요.",
        false,
      );
    } else {
      this.setLibraryMessage(
        "공유 링크를 만들었어요. 복사해서 다른 선생님께 전달해 보세요.",
        false,
      );
    }
    output.focus();
    output.select();
  }

  private async copyShareLink(): Promise<void> {
    const output = this.q<HTMLInputElement>("#share-link-output");
    const link = this.shareLink || output.value;
    if (!link) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        this.setLibraryMessage("링크를 복사했어요.", false);
        return;
      }
    } catch {
      // Fall through to manual selection.
    }
    output.focus();
    output.select();
    this.setLibraryMessage(
      "링크를 길게 눌러 직접 복사해 주세요.",
      false,
    );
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

    const confirmed = await this.confirmDialog.open(
      {
        title: "가져올까요?",
        message: formatImportSummary(result),
        confirmLabel: "가져오기",
        cancelLabel: "취소",
        tone: "primary",
      },
      this.q<HTMLButtonElement>("#import-library-btn"),
    );
    if (!confirmed) return;

    this.app.applyLibraryImport(result);
    this.loadAnnouncementFields();
    this.refreshFromSettings();
    this.renderPresetsList();
    this.renderMilestones();
    this.syncAppInfo();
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
    this.q("#app-notify-support").textContent =
      typeof Notification === "undefined"
        ? "지원되지 않음"
        : Notification.permission === "granted"
          ? "지원됨 (권한 허용됨)"
          : Notification.permission === "denied"
            ? "지원됨 (권한 차단됨)"
            : "지원됨 (권한 필요)";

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
          "음성, 소리, 화면 설정이 기본값으로 돌아가요. 편집한 문구와 수업 리듬, 나만의 프리셋, 추가 알림 시점은 그대로 남아요.",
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
