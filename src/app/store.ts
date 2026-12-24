import { AudioEngine } from "../audio/engine";
import { SpeechService, type VoiceStatus } from "../audio/speech";
import {
  getBuiltInPreset,
  isBuiltInPresetId,
  resolveAnnouncements,
} from "../domain/presets";
import {
  MAX_EXTRA_MILESTONES,
  createMilestoneId,
  sanitizeExtraMilestone,
  sanitizeExtraMilestones,
} from "../domain/milestones";
import {
  MAX_USER_PRESETS,
  sanitizeUserPreset,
  sanitizeUserPresets,
} from "../domain/user-presets";
import {
  MAX_USER_SEQUENCES,
  appendStepRecord,
  buildStepRecord,
  findBuiltInSequence,
  getNextOccurrence,
  getNextSequenceStep,
  getPreviousOccurrence,
  getSequenceTemplate,
  hasNextSequenceStep,
  isSequenceInterstitial,
  occurrenceOrdinal,
  sanitizeUserSequenceTemplate,
  sanitizeUserSequences,
  startSequence as createSequenceSession,
  startSequenceStep,
  startSequenceWithSteps,
  truncateCompletedSteps,
} from "../domain/sequences";
import { formatRemainingForSpeech } from "../domain/time-speech";
import {
  MAX_MINUTES,
  MINUTE_MS,
  addMinutes as addTimerMinutes,
  dueAnnouncements,
  extendAfterFinish,
  formatRemaining,
  normalizeMinutes,
  pauseTimer,
  remainingMs,
  resumeTimer,
  startTimer,
  subtractMinute as subtractTimerMinute,
} from "../domain/timer";
import {
  cloneAnnouncementOverrides,
  encodeShareCode,
  libraryFilename,
  mergeAnnouncementOverrides,
  parseLibraryJson,
  parseShareCode,
  sanitizeAnnouncementOverrides,
  serializeLibraryExport,
  type LibraryImportResult,
  type LibraryImportSuccess,
} from "../domain/library";
import {
  MAX_ANNOUNCEMENT_LENGTH,
  getDefaultAnnouncementTemplate,
} from "../domain/presets";
import type {
  ActiveTimer,
  AnnouncementField,
  AnnouncementOverrides,
  BuiltInPresetId,
  CustomPreset,
  ExtraMilestone,
  PresetId,
  RecentPreset,
  SequenceTemplate,
  Settings,
  Theme,
  TimerPreset,
  UserPreset,
} from "../domain/types";
import {
  enterFullscreen,
  isFullscreenActive,
  isFullscreenSupported,
  onFullscreenChange,
  toggleFullscreen,
} from "../platform/fullscreen";
import { InstallManager } from "../platform/install";
import {
  WakeLockManager,
  isWakeLockSupported,
} from "../platform/wake-lock";
import {
  loadAnnouncementOverrides,
  loadExtraMilestones,
  loadUserPresets,
  loadUserSequences,
  saveAnnouncementOverrides,
  saveExtraMilestones,
  saveUserPresets,
  saveUserSequences,
} from "../storage/library";
import {
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  addRecent,
  clearActive,
  loadActiveForBoot,
  loadRecent,
  loadSettings,
  migrateV1Storage,
  restoreActive,
  saveActive,
  saveRecent,
  saveSettings,
  sanitizeSettings,
} from "../storage/local";

export type Route = "home" | "timer" | "settings";

export interface Announcement {
  text: string;
}

export interface AppSnapshot {
  route: Route;
  settings: Settings;
  active: ActiveTimer | null;
  recent: RecentPreset[];
  announcements: AnnouncementOverrides;
  userSequences: SequenceTemplate[];
  userPresets: UserPreset[];
  extraMilestones: ExtraMilestone[];
  muted: boolean;
  screenLocked: boolean;
  voiceStatus: VoiceStatus;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  wakeLockSupported: boolean;
  canInstall: boolean;
  isStandalone: boolean;
  offlineSupported: boolean;
}

type EventMap = {
  route: [];
  state: [];
  announcement: [Announcement];
  voice: [VoiceStatus];
  toast: [string];
};

type Listener<K extends keyof EventMap> = (...args: EventMap[K]) => void;

const THEME_COLORS: Record<Theme, string> = {
  light: "#F7F7F8",
  dark: "#0E0E10",
  contrast: "#000000",
  chalkboard: "#0C2A20",
};

const FINISH_AUDIO_WINDOW_MS = 30_000;
const TICK_INTERVAL_MS = 250;
export const SPEECH_PREVIEW_TEXT =
  "음성 안내 미리 듣기입니다. 3분 발표를 시작합니다. 1분 남았습니다.";

function createTabId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `tab-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // Fall through to the random fallback.
  }
  return `tab-${Math.random().toString(36).slice(2, 10)}`;
}

export function parseRoute(hash: string): Route {
  const cleaned = hash
    .replace(/^#\/?/, "")
    .split(/[?&]/)[0]
    ?.toLowerCase();
  if (cleaned === "timer" || cleaned === "settings") return cleaned;
  return "home";
}

/**
 * Central application store: owns timer and sequence state, storage
 * persistence, tick scheduling, and browser services (speech, Web Audio,
 * wake lock, fullscreen, install prompt, notifications, multi-tab sync).
 * Views subscribe to events and never mutate state directly.
 */
export class TalkingTimerApp {
  readonly engine = new AudioEngine();
  readonly speech = new SpeechService();
  readonly install = new InstallManager();
  private readonly wakeLock = new WakeLockManager();
  private readonly tabId = createTabId();

  settings: Settings;
  active: ActiveTimer | null;
  recent: RecentPreset[];
  announcements: AnnouncementOverrides;
  userSequences: SequenceTemplate[];
  userPresets: UserPreset[];
  extraMilestones: ExtraMilestone[];
  muted = false;
  screenLocked = false;
  route: Route;
  voiceStatus: VoiceStatus;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  wakeLockSupported: boolean;
  canInstall: boolean;
  isStandalone: boolean;

  private readonly listeners = new Map<
    keyof EventMap,
    Set<(...args: unknown[]) => void>
  >();

  private tickerId: ReturnType<typeof setInterval> | null = null;
  private autoReturnTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStateSignature = "";
  private deferredFinish: { text: string; finishedAt: number | null } | null = null;
  private focusPendingGesture = false;
  private wakeLockToastShown = false;
  private speechPreviewActive = false;
  private mediaQuery: MediaQueryList | null = null;
  private darkQuery: MediaQueryList | null = null;

  constructor() {
    const now = Date.now();
    migrateV1Storage(now);
    this.settings = loadSettings();
    this.recent = loadRecent();
    this.announcements = loadAnnouncementOverrides();
    this.userSequences = loadUserSequences();
    this.userPresets = loadUserPresets();
    this.extraMilestones = loadExtraMilestones();
    this.active = loadActiveForBoot(now);
    // A freshly loaded page takes ownership of a restored session so a reload
    // continues to drive audio and state (and demotes any older live tab).
    if (this.active && this.active.owner !== this.tabId) {
      this.active = { ...this.active, owner: this.tabId };
      saveActive(this.active);
    }
    this.voiceStatus = this.speech.getStatus();
    this.fullscreenSupported = isFullscreenSupported();
    this.fullscreenActive = this.fullscreenSupported && isFullscreenActive();
    this.wakeLockSupported = isWakeLockSupported();
    this.canInstall = this.install.canInstall();
    this.isStandalone = this.install.isStandalone();
    this.engine.setChimeVolume(this.settings.chimeVolume);

    const requested = parseRoute(window.location.hash);
    this.route = this.resolveRoute(requested, this.active);
    const canonical = `#/${this.route}`;
    if (window.location.hash !== canonical) {
      window.history.replaceState(window.history.state, "", canonical);
    }

    this.watchMediaPreferences();
    this.applyDocumentSettings();
    this.bindServices();
    this.bindLifecycle();
  }

  get offlineSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      import.meta.env.PROD
    );
  }

  /** True when another tab owns the active timer (this tab only mirrors it). */
  get isFollower(): boolean {
    const owner = this.active?.owner;
    return Boolean(owner && owner !== this.tabId);
  }

  /* ---------------------------------------------------------------------- */
  /* Events                                                                 */
  /* ---------------------------------------------------------------------- */

  on<K extends keyof EventMap>(event: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = listener as unknown as (...args: unknown[]) => void;
    set.add(wrapped);
    return () => {
      set.delete(wrapped);
    };
  }

  private emit<K extends keyof EventMap>(event: K, ...args: EventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of [...set]) {
      listener(...args);
    }
  }

  getSnapshot(): AppSnapshot {
    return {
      route: this.route,
      settings: this.settings,
      active: this.active,
      recent: this.recent,
      announcements: this.announcements,
      userSequences: this.userSequences,
      userPresets: this.userPresets,
      extraMilestones: this.extraMilestones,
      muted: this.muted,
      screenLocked: this.screenLocked,
      voiceStatus: this.voiceStatus,
      fullscreenSupported: this.fullscreenSupported,
      fullscreenActive: this.fullscreenActive,
      wakeLockSupported: this.wakeLockSupported,
      canInstall: this.canInstall,
      isStandalone: this.isStandalone,
      offlineSupported: this.offlineSupported,
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Setup                                                                  */
  /* ---------------------------------------------------------------------- */

  private resolveRoute(requested: Route, active: ActiveTimer | null): Route {
    if (active) return requested === "settings" ? "settings" : "timer";
    return requested === "settings" ? "settings" : "home";
  }

  private prefersReducedMotion(): boolean {
    return this.mediaQuery?.matches ?? false;
  }

  /** Theme actually applied: the system light/dark choice when enabled. */
  effectiveTheme(): Theme {
    if (this.settings.followSystemTheme) {
      return this.darkQuery?.matches ? "dark" : "light";
    }
    return this.settings.theme;
  }

  private applyDocumentSettings(): void {
    const root = document.documentElement;
    const theme = this.effectiveTheme();
    root.dataset.theme = theme;
    const reduceMotion =
      this.settings.reducedMotion || this.prefersReducedMotion();
    root.classList.toggle("reduce-motion", reduceMotion);
    root.dataset.reduceMotion = String(reduceMotion);
    root.classList.toggle("display-large", this.settings.displaySize === "large");
    root.dataset.displaySize = this.settings.displaySize;

    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (meta) meta.content = THEME_COLORS[theme];
  }

  private watchMediaPreferences(): void {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.mediaQuery = query;
    const onMotionChange = (): void => {
      this.applyDocumentSettings();
    };
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onMotionChange);
    } else if (typeof query.addListener === "function") {
      query.addListener(onMotionChange);
    }

    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    this.darkQuery = dark;
    const onDarkChange = (): void => {
      if (!this.settings.followSystemTheme) return;
      this.applyDocumentSettings();
      this.emitState(Date.now(), true);
    };
    if (typeof dark.addEventListener === "function") {
      dark.addEventListener("change", onDarkChange);
    } else if (typeof dark.addListener === "function") {
      dark.addListener(onDarkChange);
    }
  }

  private bindServices(): void {
    this.speech.subscribe((status) => {
      if (status === this.voiceStatus) return;
      this.voiceStatus = status;
      this.emit("voice", status);
    });

    this.speech.subscribeVoices(() => {
      this.emit("voice", this.voiceStatus);
    });

    this.install.subscribe(() => {
      const canInstall = this.install.canInstall();
      const isStandalone = this.install.isStandalone();
      if (canInstall === this.canInstall && isStandalone === this.isStandalone) {
        return;
      }
      this.canInstall = canInstall;
      this.isStandalone = isStandalone;
      this.emitState(Date.now(), true);
    });

    onFullscreenChange(() => {
      const active = this.fullscreenSupported && isFullscreenActive();
      if (active === this.fullscreenActive) return;
      this.fullscreenActive = active;
      this.emitState(Date.now(), true);
    });
  }

  private bindLifecycle(): void {
    document.addEventListener("visibilitychange", () => {
      this.handleVisibilityChange();
    });
    window.addEventListener("focus", () => {
      this.handleWindowFocus();
    });
    window.addEventListener("pageshow", () => {
      this.handleWindowFocus();
    });
    window.addEventListener("popstate", () => {
      this.syncFromLocation();
    });
    window.addEventListener("hashchange", () => {
      this.syncFromLocation();
    });
    window.addEventListener("storage", (event) => {
      this.handleStorageEvent(event);
    });

    // Restored running timers need one user gesture before Web Audio can
    // resume; capture the first interaction anywhere in the page.
    window.addEventListener(
      "pointerdown",
      () => {
        this.handleUserGesture();
      },
      { capture: true, passive: true },
    );
    window.addEventListener(
      "keydown",
      () => {
        this.handleUserGesture();
      },
      { capture: true },
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Audio helpers                                                          */
  /* ---------------------------------------------------------------------- */

  unlockAudio(): void {
    void this.engine.unlock();
  }

  private cancelSpeech(): void {
    this.speech.cancel();
    this.speechPreviewActive = false;
    this.engine.duckFocus(false);
  }

  private handleUserGesture(): void {
    if (this.active?.status !== "running" || this.isFollower) return;
    if (!this.focusPendingGesture && this.engine.getContextState() === "running") {
      return;
    }
    this.focusPendingGesture = false;
    void this.engine.unlock();
    this.syncFocusSound();
  }

  private isFocusSoundAllowed(): boolean {
    return (
      this.active?.status === "running" &&
      !this.isFollower &&
      !this.muted &&
      !this.settings.examMode &&
      document.visibilityState !== "hidden" &&
      this.settings.focusSound !== "none"
    );
  }

  private syncFocusSound(): void {
    if (!this.isFocusSoundAllowed()) {
      this.engine.stopFocus();
      return;
    }

    const type = this.settings.focusSound;
    if (type === "none") {
      this.engine.stopFocus();
      return;
    }

    if (this.engine.getFocusType() === type) {
      this.engine.setFocusVolume(this.settings.focusVolume);
    } else {
      this.engine.startFocus(type, this.settings.focusVolume);
    }
  }

  private syncWakeLock(): void {
    const shouldHold =
      this.settings.wakeLock &&
      !this.isFollower &&
      this.active?.status === "running" &&
      document.visibilityState !== "hidden";

    if (!shouldHold) {
      this.wakeLock.release();
      return;
    }

    if (!this.wakeLockSupported) {
      this.notifyWakeLockUnavailable();
      return;
    }

    void this.wakeLock.acquire().then((ok) => {
      const stillWanted =
        this.settings.wakeLock &&
        !this.isFollower &&
        this.active?.status === "running" &&
        document.visibilityState !== "hidden";
      if (!ok && stillWanted) this.notifyWakeLockUnavailable();
    });
  }

  private notifyWakeLockUnavailable(): void {
    if (this.wakeLockToastShown) return;
    this.wakeLockToastShown = true;
    this.emit(
      "toast",
      "화면이 자동으로 꺼질 수 있어요. 기기 설정에서 화면 꺼짐 시간을 늘려 주세요.",
    );
  }

  /**
   * Takes ownership of a timer that another tab was driving. Called before
   * mutating an active session so the old owner tab becomes a silent follower.
   */
  private claimOwnership(): void {
    const active = this.active;
    if (!active || active.owner === this.tabId) return;
    this.active = { ...active, owner: this.tabId };
    saveActive(this.active);
    if (active.status === "running") {
      this.unlockAudio();
      this.syncFocusSound();
      this.syncWakeLock();
    }
    this.emitState(Date.now(), true);
  }

  /* ---------------------------------------------------------------------- */
  /* Sound previews                                                         */
  /* ---------------------------------------------------------------------- */

  previewSpeech(): boolean {
    const ok = this.speech.speak(
      SPEECH_PREVIEW_TEXT,
      this.settings.voiceRate,
      this.settings.preferredVoiceURI,
      { volume: this.settings.speechVolume / 100 },
    );
    if (!ok) {
      this.speechPreviewActive = false;
      this.emit("toast", "한국어 음성이 없어 미리 들을 수 없어요.");
      return false;
    }
    this.speechPreviewActive = true;
    return true;
  }

  previewChime(): void {
    this.engine.playChime(this.settings.chimePattern);
  }

  previewFocusSound(): void {
    const type = this.settings.focusSound;
    if (type === "none") {
      this.emit("toast", "무음은 미리 들을 소리가 없어요.");
      return;
    }
    this.engine.previewFocus(type, this.settings.focusVolume);
  }

  stopPreviews(): void {
    this.engine.stopPreview();
    if (this.speechPreviewActive) {
      this.cancelSpeech();
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Lifecycle                                                              */
  /* ---------------------------------------------------------------------- */

  private sequenceTransitionMs(): number {
    return this.settings.sequenceTransitionSeconds * 1000;
  }

  /** Called once by main.ts after the first view has been mounted. */
  afterMount(): void {
    const now = Date.now();
    this.lastStateSignature = "";
    if (this.active) {
      if (this.active.status === "running") this.focusPendingGesture = true;
      this.processTick(now);

      let current = this.active;
      if (current && isSequenceInterstitial(current) && current.sequence) {
        const transitionMs = this.sequenceTransitionMs();
        if (transitionMs > 0 && !this.isFollower) {
          // Re-arm the countdown from "now" so reloading never cascades
          // through old timestamps.
          const rearmed: ActiveTimer = {
            ...current,
            sequence: { ...current.sequence, pendingNextAt: now + transitionMs },
          };
          this.active = rearmed;
          saveActive(rearmed);
          this.lastStateSignature = "";
          this.startTicker();
          current = rearmed;
        } else if (transitionMs <= 0 && current.sequence.pendingNextAt != null) {
          const cleared: ActiveTimer = {
            ...current,
            sequence: { ...current.sequence, pendingNextAt: null },
          };
          this.active = cleared;
          if (!this.isFollower) saveActive(cleared);
          this.lastStateSignature = "";
          current = cleared;
        }
      } else if (this.active?.status === "running") {
        this.startTicker();
      }

      this.scheduleAutoReturn(current, now, current?.finishedAt ?? now);
    }
    this.emitState(now, true);
  }

  private handleVisibilityChange(): void {
    const now = Date.now();
    if (document.visibilityState === "hidden") {
      this.engine.pageHidden();
      if (this.active?.status === "running") this.wakeLock.release();
      if (isSequenceInterstitial(this.active)) this.stopTicker();
      return;
    }

    this.processTick(now);

    let current = this.active;
    if (current && isSequenceInterstitial(current) && current.sequence) {
      const transitionMs = this.sequenceTransitionMs();
      if (transitionMs > 0 && !this.isFollower) {
        // Coming back to a finished step always re-arms a fresh countdown;
        // nothing advances automatically while hidden.
        const rearmed: ActiveTimer = {
          ...current,
          sequence: { ...current.sequence, pendingNextAt: now + transitionMs },
        };
        this.active = rearmed;
        saveActive(rearmed);
        this.lastStateSignature = "";
        this.startTicker();
        this.emitState(now, true);
        current = rearmed;
      } else if (transitionMs <= 0 && current.sequence.pendingNextAt != null) {
        const cleared: ActiveTimer = {
          ...current,
          sequence: { ...current.sequence, pendingNextAt: null },
        };
        this.active = cleared;
        if (!this.isFollower) saveActive(cleared);
        this.lastStateSignature = "";
        current = cleared;
        this.emitState(now, true);
      }
    }

    this.flushDeferredFinish(now);

    current = this.active;
    if (current?.status === "running") {
      this.startTicker();
      if (!this.isFollower) {
        void this.engine.unlock();
        this.syncFocusSound();
        this.syncWakeLock();
      }
    }
  }

  private handleWindowFocus(): void {
    const now = Date.now();
    this.processTick(now);
    this.flushDeferredFinish(now);
    if (this.active?.status === "running") {
      this.startTicker();
      this.syncWakeLock();
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Multi-tab sync (storage events)                                        */
  /* ---------------------------------------------------------------------- */

  private handleStorageEvent(event: StorageEvent): void {
    const key = event.key;
    if (!key) return;
    const now = Date.now();
    switch (key) {
      case STORAGE_KEYS.settings: {
        this.settings = loadSettings();
        this.engine.setChimeVolume(this.settings.chimeVolume);
        this.applyDocumentSettings();
        if (this.settings.examMode || !this.settings.voiceEnabled) this.cancelSpeech();
        this.syncFocusSound();
        this.syncWakeLock();
        this.emitState(now, true);
        return;
      }
      case STORAGE_KEYS.recent:
        this.recent = loadRecent();
        this.emitState(now, true);
        return;
      case STORAGE_KEYS.announcements:
        this.announcements = loadAnnouncementOverrides();
        this.emitState(now, true);
        return;
      case STORAGE_KEYS.sequences:
        this.userSequences = loadUserSequences();
        this.emitState(now, true);
        return;
      case STORAGE_KEYS.presets:
        this.userPresets = loadUserPresets();
        this.emitState(now, true);
        return;
      case STORAGE_KEYS.milestones:
        this.extraMilestones = loadExtraMilestones();
        this.emitState(now, true);
        return;
      case STORAGE_KEYS.active:
        this.adoptRemoteActive(event.newValue, now);
        return;
      default:
        return;
    }
  }

  /** Mirrors another tab's timer change without writing storage back. */
  private adoptRemoteActive(rawValue: string | null, now: number): void {
    const currentJson = this.active ? JSON.stringify(this.active) : null;
    if (rawValue === currentJson) return;

    let remote: ActiveTimer | null = null;
    if (rawValue != null) {
      try {
        remote = restoreActive(JSON.parse(rawValue), now);
      } catch {
        remote = null;
      }
    }

    const hadActive = this.active !== null;
    if (!remote) {
      if (!hadActive) return;
      this.stopTicker();
      this.clearAutoReturnTimer();
      this.cancelSpeech();
      this.engine.stopFocus();
      this.engine.stopPreview();
      this.wakeLock.release();
      this.deferredFinish = null;
      this.focusPendingGesture = false;
      this.screenLocked = false;
      this.active = null;
      this.lastStateSignature = "";
      if (this.route === "timer") this.navigate("home", { replace: true });
      this.emitState(now, true);
      return;
    }

    this.stopTicker();
    this.clearAutoReturnTimer();
    this.screenLocked = false;
    this.active = remote;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    if (
      remote.status === "running" ||
      (isSequenceInterstitial(remote) && remote.sequence?.pendingNextAt != null)
    ) {
      this.startTicker();
    }
    if (this.isFollower) {
      this.cancelSpeech();
      this.engine.stopFocus();
      this.wakeLock.release();
      this.focusPendingGesture = false;
    } else {
      this.focusPendingGesture = remote.status === "running";
      this.syncFocusSound();
      this.syncWakeLock();
    }
    if (this.route === "home") this.navigate("timer", { replace: true, focus: false });
    this.scheduleAutoReturn(remote, now, remote.finishedAt ?? now);
    this.emitState(now, true);
    if (!hadActive) this.emit("toast", "다른 탭에서 시작한 타이머를 이어받았어요.");
  }

  /* ---------------------------------------------------------------------- */
  /* Routing                                                                */
  /* ---------------------------------------------------------------------- */

  private focusMain(): void {
    const main = document.getElementById("main-content");
    main?.focus({ preventScroll: true });
  }

  navigate(
    route: Route,
    options: { push?: boolean; replace?: boolean; focus?: boolean; from?: Route } = {},
  ): void {
    const target = this.resolveRoute(route, this.active);
    const hash = `#/${target}`;

    if (target !== "timer" && this.screenLocked) this.screenLocked = false;

    if (target !== this.route) {
      const state = options.from ? { ttFrom: options.from } : null;
      if (options.push) {
        window.history.pushState(state, "", hash);
      } else {
        window.history.replaceState(state, "", hash);
      }
      this.route = target;
      this.lastStateSignature = "";
      this.updateDocumentTitle();
      this.emit("route");
      if (options.focus !== false) this.focusMain();
    } else if (window.location.hash !== hash) {
      window.history.replaceState(window.history.state, "", hash);
    }
  }

  private syncFromLocation(): void {
    const requested = parseRoute(window.location.hash);
    const target = this.resolveRoute(requested, this.active);
    const canonical = `#/${target}`;
    if (window.location.hash !== canonical) {
      window.history.replaceState(window.history.state, "", canonical);
    }
    if (target === this.route) return;
    if (target !== "timer" && this.screenLocked) this.screenLocked = false;
    this.route = target;
    this.lastStateSignature = "";
    this.updateDocumentTitle();
    this.emit("route");
    this.focusMain();
  }

  openSettings(): void {
    this.navigate("settings", { push: true, from: this.route });
  }

  backFromSettings(): void {
    const state = window.history.state as { ttFrom?: unknown } | null;
    if (state && typeof state.ttFrom === "string") {
      window.history.back();
      return;
    }
    this.navigate(this.active ? "timer" : "home", { replace: true });
  }

  /* ---------------------------------------------------------------------- */
  /* Starting, pausing, finishing                                           */
  /* ---------------------------------------------------------------------- */

  startBuiltin(id: BuiltInPresetId): void {
    const preset = getBuiltInPreset(id);
    this.startPreset(preset, Date.now(), preset.minutes);
  }

  startCustom(minutes: number): boolean {
    if (
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > MAX_MINUTES
    ) {
      return false;
    }

    this.settings = { ...this.settings, customMinutes: minutes };
    saveSettings(this.settings);

    const preset: CustomPreset = { minutes, kind: "focus" };
    this.startPreset(preset, Date.now(), minutes);
    return true;
  }

  /** Starts a saved user preset with its own label while sharing custom texts. */
  startUserPreset(id: string): boolean {
    const preset = this.userPresets.find((item) => item.id === id);
    if (!preset) return false;
    const now = Date.now();
    const base = startTimer(
      { minutes: preset.minutes, kind: preset.kind } satisfies CustomPreset,
      now,
    );
    const active: ActiveTimer = {
      ...base,
      label: preset.label,
      userPresetId: preset.id,
    };
    const recentEntry: RecentPreset = {
      presetId: "custom",
      minutes: preset.minutes,
      usedAt: now,
      userPresetId: preset.id,
      label: preset.label,
    };
    this.beginSession(active, now, recentEntry);
    return true;
  }

  startRecent(entry: RecentPreset): void {
    if (entry.userPresetId && this.startUserPreset(entry.userPresetId)) {
      return;
    }
    if (entry.presetId === "custom") {
      this.startCustom(entry.minutes);
      return;
    }
    if (isBuiltInPresetId(entry.presetId)) {
      this.startBuiltin(entry.presetId);
    }
  }

  /** Home-screen Space shortcut: last used preset, or 발표 3분 on first run. */
  startQuick(): void {
    const last = this.recent[0];
    if (last) {
      this.startRecent(last);
    } else {
      this.startBuiltin("presentation3");
    }
  }

  private startPreset(
    preset: TimerPreset | CustomPreset,
    now: number,
    recentMinutes: number,
  ): void {
    const active = startTimer(preset, now);
    const minutes =
      active.presetId === "custom"
        ? normalizeMinutes(recentMinutes)
        : getBuiltInPreset(active.presetId).minutes;
    const recentEntry: RecentPreset = {
      presetId: active.presetId,
      minutes,
      usedAt: now,
    };
    this.beginSession(active, now, recentEntry);
  }

  private beginSession(
    active: ActiveTimer,
    now: number,
    recentEntry?: RecentPreset,
  ): void {
    this.stopPreviews();
    this.unlockAudio();
    this.clearAutoReturnTimer();
    this.active = { ...active, owner: this.tabId };
    this.deferredFinish = null;
    this.focusPendingGesture = false;
    this.screenLocked = false;

    if (recentEntry) {
      this.recent = addRecent(this.recent, recentEntry);
      saveRecent(this.recent);
    }
    saveActive(this.active);

    this.lastStateSignature = "";
    this.navigate("timer", { push: true });

    // Start the focus bed first so the start announcement can duck it, then
    // evaluate immediately inside the click/keydown gesture: this paints
    // 03:00 without a tick delay and lets iOS start TTS.
    this.syncFocusSound();
    this.processTick(now);
    this.startTicker();
    this.syncWakeLock();
    if (this.settings.fullscreenOnStart) {
      void this.enterFullscreenOnStart();
    }
  }

  private async enterFullscreenOnStart(): Promise<void> {
    if (!this.fullscreenSupported || this.fullscreenActive) return;
    try {
      await enterFullscreen(document.documentElement);
      if (isFullscreenActive()) {
        this.fullscreenActive = true;
        this.emitState(Date.now(), true);
      }
    } catch {
      // Best-effort enhancement: silently ignore a blocked auto fullscreen.
    }
  }

  togglePrimary(): void {
    if (!this.active) return;
    if (this.active.status === "finished") {
      if (isSequenceInterstitial(this.active)) {
        this.startNextSequenceStepNow();
      } else {
        this.restart();
      }
    } else if (this.active.status === "paused") {
      this.resume();
    } else {
      this.pause();
    }
  }

  pause(): void {
    if (!this.active || this.active.status !== "running") return;
    this.claimOwnership();
    const current = this.active;
    if (!current) return;
    const now = Date.now();
    const paused = pauseTimer(current, now);
    if (paused === current) {
      // Time already ran out; let the tick deliver the finish announcement.
      this.processTick(now);
      return;
    }

    this.active = paused;
    saveActive(paused);
    this.stopTicker();
    this.cancelSpeech();
    this.engine.stopFocus();
    this.wakeLock.release();
    this.emitState(now, true);
  }

  resume(): void {
    if (!this.active || this.active.status !== "paused") return;
    this.claimOwnership();
    const current = this.active;
    if (!current) return;
    const now = Date.now();
    this.active = resumeTimer(current, now);
    saveActive(this.active);
    this.unlockAudio();

    this.processTick(now);
    if (this.active?.status === "running") {
      this.startTicker();
      this.syncFocusSound();
      this.syncWakeLock();
    }
    this.emitState(now, false);
  }

  /** +1 minute shortcut kept for existing callers and tests. */
  addMinute(): boolean {
    return this.addMinutes(1);
  }

  /** Extends the current timer by 1 or 5 whole minutes (capped at 180). */
  addMinutes(count: number): boolean {
    if (!this.active) return false;
    if (!Number.isInteger(count) || count < 1 || count > 5) return false;
    this.claimOwnership();
    const current = this.active;
    if (!current) return false;
    const now = Date.now();
    const next = addTimerMinutes(current, now, count, this.extraMilestones);
    if (next === current) {
      if (current.status !== "finished") {
        this.emit("toast", `최대 ${MAX_MINUTES}분까지 늘릴 수 있어요.`);
      }
      return false;
    }

    this.active = next;
    saveActive(next);
    if (next.status === "running") this.startTicker();
    this.emitState(now, true);
    return true;
  }

  /** Cuts up to one minute from the remaining time (planned total stays). */
  subtractMinute(): boolean {
    if (!this.active) return false;
    this.claimOwnership();
    const current = this.active;
    if (!current) return false;
    const now = Date.now();
    const next = subtractTimerMinute(current, now, this.extraMilestones);
    if (next === current) return false;

    if (next.status === "paused" && (next.remainingMs ?? 0) <= 0) {
      this.active = { ...next, status: "running", remainingMs: null, endsAt: now };
    } else {
      this.active = next;
    }
    saveActive(this.active);
    this.processTick(now);
    if (this.active?.status === "running") this.startTicker();
    this.emit("toast", "1분 줄였어요.");
    this.emitState(now, true);
    return true;
  }

  /** Finish-screen extension: 1분 더 / 5분 더 for single timers. */
  extendFinished(minutes: number): boolean {
    if (minutes !== 1 && minutes !== 5) return false;
    this.claimOwnership();
    const current = this.active;
    if (!current || current.status !== "finished" || current.sequence) return false;
    const now = Date.now();
    const extended = extendAfterFinish(current, minutes, now);
    if (extended.status !== "running") return false;
    const next: ActiveTimer = { ...extended, owner: this.tabId };

    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = next;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(next);

    this.processTick(now);
    this.deliverAnnouncements([`${minutes}분 더 드립니다.`], false, now, false, null);
    this.startTicker();
    this.syncFocusSound();
    this.syncWakeLock();
    this.emitState(now, true);
    return true;
  }

  restart(): void {
    if (!this.active || this.active.status !== "finished") return;
    const now = Date.now();
    if (this.active.sequence) {
      const run = this.active.sequence;
      this.beginSession(
        startSequenceWithSteps(run.templateId, run.templateLabel, run.steps, now),
        now,
      );
      return;
    }

    const previous = this.active;
    if (previous.userPresetId) {
      if (this.startUserPreset(previous.userPresetId)) return;
      const minutes = normalizeMinutes(Math.round(previous.plannedMs / MINUTE_MS));
      const fallback: ActiveTimer = {
        ...startTimer({ minutes, kind: previous.kind }, now),
        label: previous.label,
      };
      this.beginSession(fallback, now, {
        presetId: "custom",
        minutes,
        usedAt: now,
        label: previous.label,
      });
      return;
    }

    const presetId = previous.presetId;
    if (presetId === "custom") {
      const minutes = normalizeMinutes(Math.round(previous.plannedMs / MINUTE_MS));
      this.startPreset({ minutes, kind: "focus" }, now, minutes);
      return;
    }
    const preset = getBuiltInPreset(presetId);
    this.startPreset(preset, now, preset.minutes);
  }

  /** Clear the session immediately and return home. */
  resetToHome(): void {
    this.stopTicker();
    this.clearAutoReturnTimer();
    this.cancelSpeech();
    this.engine.stopFocus();
    this.engine.stopPreview();
    this.wakeLock.release();
    this.deferredFinish = null;
    this.focusPendingGesture = false;
    this.screenLocked = false;
    this.active = null;
    clearActive();
    this.lastStateSignature = "";
    this.navigate("home", { push: true });
    this.emitState(Date.now(), true);
  }

  goHomeFromFinished(): void {
    if (this.active?.status === "finished" || this.active == null) {
      this.resetToHome();
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Screen lock (kiosk)                                                    */
  /* ---------------------------------------------------------------------- */

  setScreenLocked(locked: boolean): void {
    if (this.screenLocked === locked) return;
    this.screenLocked = locked;
    this.emitState(Date.now(), true);
  }

  /* ---------------------------------------------------------------------- */
  /* Classroom rhythm sequences                                             */
  /* ---------------------------------------------------------------------- */

  startSequence(templateId: string): boolean {
    const template = getSequenceTemplate(templateId, this.userSequences);
    if (!template) return false;
    const now = Date.now();
    this.beginSession(createSequenceSession(template, now), now);
    return true;
  }

  saveUserSequence(template: SequenceTemplate): SequenceTemplate | null {
    const sanitized = sanitizeUserSequenceTemplate({
      ...template,
      builtIn: false,
    });
    if (!sanitized) return null;

    const next = this.userSequences.map((item) => item);
    const index = next.findIndex((item) => item.id === sanitized.id);
    if (index >= 0) {
      next[index] = sanitized;
    } else {
      if (next.length >= MAX_USER_SEQUENCES) {
        this.emit(
          "toast",
          `수업 리듬은 최대 ${MAX_USER_SEQUENCES}개까지 저장할 수 있어요.`,
        );
        return null;
      }
      next.push(sanitized);
    }

    this.userSequences = next;
    saveUserSequences(next);
    this.emit("toast", "수업 리듬을 저장했어요.");
    this.emitState(Date.now(), true);
    return sanitized;
  }

  deleteUserSequence(id: string): void {
    if (findBuiltInSequence(id)) return;
    const next = this.userSequences.filter((template) => template.id !== id);
    if (next.length === this.userSequences.length) return;
    this.userSequences = next;
    saveUserSequences(next);
    this.emit("toast", "수업 리듬을 삭제했어요.");
    this.emitState(Date.now(), true);
  }

  /** Interstitial "바로 시작" / Space. */
  startNextSequenceStepNow(): void {
    if (!isSequenceInterstitial(this.active)) return;
    this.advanceSequenceToNext(Date.now());
  }

  private advanceSequenceToNext(now: number): void {
    const current = this.active;
    if (!current?.sequence || !isSequenceInterstitial(current)) return;
    const run = current.sequence;
    const nextOccurrence = getNextOccurrence(run);
    if (!nextOccurrence) return;
    const next: ActiveTimer = {
      ...startSequenceStep(
        run,
        nextOccurrence.stepIndex,
        now,
        nextOccurrence.repeatIndex,
      ),
      owner: this.tabId,
    };

    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = next;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(next);

    this.syncFocusSound();
    this.processTick(now);
    this.startTicker();
    this.syncWakeLock();
    this.emitState(now, true);
  }

  /** Skips the current running/paused step immediately without finish cues. */
  skipSequenceStep(): void {
    if (
      !this.active?.sequence ||
      (this.active.status !== "running" && this.active.status !== "paused")
    ) {
      return;
    }
    this.claimOwnership();
    const current = this.active;
    if (!current?.sequence) return;
    const now = Date.now();
    const run = current.sequence;
    const record = buildStepRecord(current, now, true);
    const runWithRecord = record ? appendStepRecord(run, record) : run;

    if (!hasNextSequenceStep(run)) {
      this.finishSequenceBySkip(now, runWithRecord);
      return;
    }

    const nextOccurrence = getNextOccurrence(run);
    if (!nextOccurrence) return;
    const next: ActiveTimer = {
      ...startSequenceStep(
        runWithRecord,
        nextOccurrence.stepIndex,
        now,
        nextOccurrence.repeatIndex,
      ),
      owner: this.tabId,
    };
    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = next;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(next);

    this.syncFocusSound();
    this.processTick(now);
    this.startTicker();
    this.syncWakeLock();
    this.emitState(now, true);
  }

  private finishSequenceBySkip(
    now: number,
    runWithRecord: NonNullable<ActiveTimer["sequence"]>,
  ): void {
    const current = this.active;
    if (!current?.sequence) return;
    this.stopTicker();
    this.clearAutoReturnTimer();
    this.cancelSpeech();
    this.engine.stopFocus();
    this.wakeLock.release();
    this.deferredFinish = null;

    const finished: ActiveTimer = {
      ...current,
      status: "finished",
      endsAt: null,
      remainingMs: null,
      finishedAt: now,
      sequence: { ...runWithRecord, pendingNextAt: null },
    };
    this.active = finished;
    this.lastStateSignature = "";
    saveActive(finished);

    this.deliverAnnouncements(["수업 리듬을 마쳤습니다."], false, now, false, null);
    this.emitState(now, true);
    this.scheduleAutoReturn(finished, now, now);
  }

  /** Confirmed by the view before calling; restarts the previous occurrence. */
  goToPreviousSequenceStep(): void {
    if (
      !this.active?.sequence ||
      (this.active.status !== "running" && this.active.status !== "paused")
    ) {
      return;
    }
    this.claimOwnership();
    const current = this.active;
    if (!current?.sequence) return;
    const run = current.sequence;
    const previous = getPreviousOccurrence(run);
    if (!previous) return;
    const now = Date.now();
    const keepCount = occurrenceOrdinal(
      {
        steps: run.steps,
        stepIndex: previous.stepIndex,
        repeatIndex: previous.repeatIndex,
      },
      previous.repeatIndex,
    );
    const truncated = truncateCompletedSteps(run, keepCount);
    const next: ActiveTimer = {
      ...startSequenceStep(
        truncated,
        previous.stepIndex,
        now,
        previous.repeatIndex,
      ),
      owner: this.tabId,
    };
    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = next;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(next);

    this.syncFocusSound();
    this.processTick(now);
    this.startTicker();
    this.syncWakeLock();
    this.emitState(now, true);
  }

  /* ---------------------------------------------------------------------- */
  /* On-demand remaining time                                               */
  /* ---------------------------------------------------------------------- */

  announceRemaining(): void {
    const active = this.active;
    if (!active) return;
    this.claimOwnership();
    const now = Date.now();
    let text: string;

    if (isSequenceInterstitial(active) && active.sequence) {
      const next = getNextSequenceStep(active.sequence);
      const pendingAt = active.sequence.pendingNextAt;
      const seconds =
        pendingAt != null ? Math.max(1, Math.ceil((pendingAt - now) / 1000)) : null;
      if (next) {
        text =
          seconds != null
            ? `다음 단계는 ${next.label}입니다. ${seconds}초 뒤 자동으로 시작합니다.`
            : `다음 단계는 ${next.label}입니다.`;
      } else {
        text = "수업 리듬을 마쳤습니다.";
      }
    } else if (active.status === "finished") {
      text = active.sequence
        ? "수업 리듬을 마쳤습니다."
        : resolveAnnouncements(active.presetId, active.plannedMs, this.announcements)
            .finish;
    } else {
      const remaining = formatRemainingForSpeech(remainingMs(active, now));
      const base = `${active.label}, ${remaining} 남았습니다.`;
      text = active.status === "paused" ? `일시정지됨. ${base}` : base;
    }

    this.deliverAnnouncements([text], false, now, false, null);
  }

  /* ---------------------------------------------------------------------- */
  /* Mute, announcements, library                                           */
  /* ---------------------------------------------------------------------- */

  toggleMute(): void {
    if (this.settings.examMode) {
      this.emit(
        "toast",
        "시험 모드에서는 소리가 꺼져 있어요. 설정에서 시험 모드를 끄세요.",
      );
      return;
    }

    this.muted = !this.muted;
    if (this.muted) {
      this.cancelSpeech();
      this.engine.stopFocus();
    } else {
      this.unlockAudio();
      if (this.active?.status === "running") {
        this.syncFocusSound();
        this.syncWakeLock();
      }
    }
    this.emitState(Date.now(), true);
    this.emit(
      "toast",
      this.muted
        ? "소리를 껐어요. 화면 자막으로 계속 안내합니다."
        : "소리를 켰어요.",
    );
  }

  setAnnouncementField(
    presetId: PresetId,
    field: AnnouncementField,
    rawValue: string | null,
  ): boolean {
    const next = cloneAnnouncementOverrides(this.announcements);
    const current = { ...(next[presetId] ?? {}) };

    if (rawValue === null) {
      delete current[field];
    } else {
      const trimmed = rawValue.trim();
      if (
        trimmed.length < 1 ||
        trimmed.length > MAX_ANNOUNCEMENT_LENGTH
      ) {
        return false;
      }
      const defaultTemplate = getDefaultAnnouncementTemplate(presetId, field);
      if (trimmed === defaultTemplate) delete current[field];
      else current[field] = trimmed;
    }

    if (Object.keys(current).length === 0) delete next[presetId];
    else next[presetId] = current;

    const sanitized = sanitizeAnnouncementOverrides(next);
    this.announcements = sanitized;
    saveAnnouncementOverrides(sanitized);
    this.emitState(Date.now(), true);
    return true;
  }

  resetAnnouncementOverride(presetId: PresetId): void {
    const next = cloneAnnouncementOverrides(this.announcements);
    delete next[presetId];
    this.announcements = sanitizeAnnouncementOverrides(next);
    saveAnnouncementOverrides(this.announcements);
    this.emitState(Date.now(), true);
  }

  /* ---------------------------------------------------------------------- */
  /* Extra milestones                                                       */
  /* ---------------------------------------------------------------------- */

  addExtraMilestone(input: { secondsBeforeEnd: number; text: string }): ExtraMilestone | null {
    if (this.extraMilestones.length >= MAX_EXTRA_MILESTONES) {
      this.emit(
        "toast",
        `추가 알림 시점은 최대 ${MAX_EXTRA_MILESTONES}개까지 저장할 수 있어요.`,
      );
      return null;
    }
    const milestone = sanitizeExtraMilestone({
      id: createMilestoneId(),
      secondsBeforeEnd: input.secondsBeforeEnd,
      text: input.text,
    });
    if (!milestone) return null;
    const next = sanitizeExtraMilestones([...this.extraMilestones, milestone]);
    this.extraMilestones = next;
    saveExtraMilestones(next);
    this.emit("toast", "알림 시점을 추가했어요.");
    this.emitState(Date.now(), true);
    return milestone;
  }

  removeExtraMilestone(id: string): void {
    const next = this.extraMilestones.filter((item) => item.id !== id);
    if (next.length === this.extraMilestones.length) return;
    this.extraMilestones = next;
    saveExtraMilestones(next);
    this.emit("toast", "알림 시점을 삭제했어요.");
    this.emitState(Date.now(), true);
  }

  /* ---------------------------------------------------------------------- */
  /* User presets                                                           */
  /* ---------------------------------------------------------------------- */

  saveUserPreset(preset: UserPreset): UserPreset | null {
    const sanitized = sanitizeUserPreset({ ...preset });
    if (!sanitized) return null;
    const next = this.userPresets.map((item) => item);
    const index = next.findIndex((item) => item.id === sanitized.id);
    if (index >= 0) {
      next[index] = sanitized;
    } else {
      if (next.length >= MAX_USER_PRESETS) {
        this.emit(
          "toast",
          `나만의 프리셋은 최대 ${MAX_USER_PRESETS}개까지 저장할 수 있어요.`,
        );
        return null;
      }
      next.push(sanitized);
    }
    this.userPresets = next;
    saveUserPresets(next);
    this.emit("toast", "프리셋을 저장했어요.");
    this.emitState(Date.now(), true);
    return sanitized;
  }

  deleteUserPreset(id: string): void {
    const next = this.userPresets.filter((item) => item.id !== id);
    if (next.length === this.userPresets.length) return;
    this.userPresets = next;
    saveUserPresets(next);
    this.emit("toast", "프리셋을 삭제했어요.");
    this.emitState(Date.now(), true);
  }

  moveUserPreset(id: string, delta: -1 | 1): void {
    const index = this.userPresets.findIndex((item) => item.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= this.userPresets.length) return;
    const next = this.userPresets.slice();
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    this.userPresets = next;
    saveUserPresets(next);
    this.emitState(Date.now(), true);
  }

  /* ---------------------------------------------------------------------- */
  /* Backup, import, and share links                                        */
  /* ---------------------------------------------------------------------- */

  createLibraryExport(): { filename: string; content: string } {
    const now = Date.now();
    return {
      filename: libraryFilename(now),
      content: serializeLibraryExport(
        this.announcements,
        this.userSequences,
        now,
        {
          presets: this.userPresets,
          milestones: this.extraMilestones,
          settings: this.settings,
        },
      ),
    };
  }

  previewLibraryImport(text: string): LibraryImportResult {
    return parseLibraryJson(
      text,
      this.userSequences,
      this.userPresets,
      this.extraMilestones,
    );
  }

  previewShareImport(code: string): LibraryImportResult {
    return parseShareCode(
      code,
      this.userSequences,
      this.userPresets,
      this.extraMilestones,
    );
  }

  /** Builds a ?share= link containing texts, rhythms, presets, and milestones. */
  createShareLink(): string {
    const code = encodeShareCode(
      this.announcements,
      this.userSequences,
      this.userPresets,
      this.extraMilestones,
      Date.now(),
    );
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?share=${code}`;
  }

  applyLibraryImport(result: LibraryImportSuccess): void {
    this.announcements = mergeAnnouncementOverrides(
      this.announcements,
      result.overrides,
    );
    this.userSequences = sanitizeUserSequences(result.sequences);
    this.userPresets = sanitizeUserPresets(result.presets);
    this.extraMilestones = sanitizeExtraMilestones(result.milestones);
    saveAnnouncementOverrides(this.announcements);
    saveUserSequences(this.userSequences);
    saveUserPresets(this.userPresets);
    saveExtraMilestones(this.extraMilestones);
    if (result.settings) this.applyImportedSettings(result.settings);
    this.emit("toast", "가져왔어요.");
    this.emitState(Date.now(), true);
  }

  private applyImportedSettings(imported: Settings): void {
    const previous = this.settings;
    const next = sanitizeSettings(imported);
    this.settings = next;
    saveSettings(next);
    if (
      (previous.voiceEnabled && !next.voiceEnabled) ||
      (!previous.examMode && next.examMode)
    ) {
      this.cancelSpeech();
    }
    this.engine.setChimeVolume(next.chimeVolume);
    this.applyDocumentSettings();
    if (this.active?.status === "running") {
      if (next.examMode) {
        this.engine.stopFocus();
      } else {
        this.unlockAudio();
        this.syncFocusSound();
      }
    }
    this.syncWakeLock();
    const now = Date.now();
    this.scheduleAutoReturn(this.active, now, now);
  }

  async installApp(): Promise<void> {
    const outcome = await this.install.promptInstall();
    if (outcome === "accepted") {
      this.emit("toast", "홈 화면에 앱을 설치했어요.");
    } else if (outcome === "dismissed") {
      this.emit("toast", "설치를 취소했어요.");
    } else {
      this.emit(
        "toast",
        "지금은 설치 창을 열 수 없어요. 브라우저 메뉴를 이용해 주세요.",
      );
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Notifications                                                          */
  /* ---------------------------------------------------------------------- */

  /** Requests permission (inside a user gesture) and enables finish alerts. */
  async enableFinishNotification(): Promise<boolean> {
    if (typeof Notification === "undefined") {
      this.emit("toast", "이 브라우저는 알림을 지원하지 않아요.");
      return false;
    }
    let permission = Notification.permission;
    if (permission === "default") {
      try {
        permission = await Notification.requestPermission();
      } catch {
        permission = "denied";
      }
    }
    if (permission !== "granted") {
      this.emit(
        "toast",
        "알림 권한이 허용되지 않아요. 브라우저 설정에서 알림을 허용해 주세요.",
      );
      return false;
    }
    this.updateSettings({ notifyOnFinish: true });
    return true;
  }

  private notifyHiddenFinish(text: string): void {
    if (!this.settings.notifyOnFinish || this.isFollower) return;
    if (document.visibilityState !== "hidden") return;
    if (typeof Notification === "undefined" || Notification.permission !== "granted") {
      return;
    }
    try {
      const notification = new Notification("말하는 교실 타이머", {
        body: text,
        tag: "talking-timer-finish",
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch {
      // Notification failures must never affect the timer.
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Settings                                                               */
  /* ---------------------------------------------------------------------- */

  updateSettings(patch: Partial<Settings>): void {
    const previous = this.settings;
    const next = sanitizeSettings({ ...previous, ...patch });
    this.settings = next;
    saveSettings(next);

    if (previous.voiceEnabled && !next.voiceEnabled) {
      this.cancelSpeech();
    }
    if (!previous.examMode && next.examMode) {
      this.cancelSpeech();
    }
    if (previous.chimeVolume !== next.chimeVolume) {
      this.engine.setChimeVolume(next.chimeVolume);
    }

    this.applyDocumentSettings();

    if (this.active?.status === "running") {
      const focusRelevant =
        previous.focusSound !== next.focusSound ||
        previous.focusVolume !== next.focusVolume ||
        previous.examMode !== next.examMode;
      if (focusRelevant) {
        if (next.examMode) {
          this.engine.stopFocus();
        } else {
          this.unlockAudio();
          this.syncFocusSound();
        }
      }
    }

    if (
      previous.wakeLock !== next.wakeLock ||
      previous.theme !== next.theme ||
      previous.followSystemTheme !== next.followSystemTheme ||
      this.active?.status === "running"
    ) {
      this.syncWakeLock();
    }

    if (previous.autoReturnSeconds !== next.autoReturnSeconds) {
      const now = Date.now();
      this.scheduleAutoReturn(this.active, now, now);
    }

    this.emitState(Date.now(), true);
  }

  resetSettings(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    saveSettings(this.settings);
    this.engine.setChimeVolume(this.settings.chimeVolume);
    this.applyDocumentSettings();
    if (this.active?.status === "running") {
      this.unlockAudio();
      this.syncFocusSound();
    }
    this.syncWakeLock();
    const now = Date.now();
    this.scheduleAutoReturn(this.active, now, now);
    this.emit("toast", "설정을 처음 값으로 되돌렸어요.");
    this.emitState(now, true);
  }

  /* ---------------------------------------------------------------------- */
  /* Fullscreen                                                             */
  /* ---------------------------------------------------------------------- */

  async toggleFullscreen(): Promise<void> {
    if (!this.fullscreenSupported) return;
    try {
      const active = await toggleFullscreen();
      this.fullscreenActive = active;
      this.emitState(Date.now(), true);
    } catch {
      this.fullscreenSupported = false;
      this.fullscreenActive = false;
      this.emitState(Date.now(), true);
      this.emit("toast", "이 브라우저에서는 전체 화면을 사용할 수 없어요.");
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Tick processing                                                        */
  /* ---------------------------------------------------------------------- */

  private shouldTick(): boolean {
    const active = this.active;
    if (!active) return false;
    if (active.status === "running") return true;
    return isSequenceInterstitial(active) && active.sequence?.pendingNextAt != null;
  }

  private startTicker(): void {
    if (this.tickerId != null || !this.shouldTick()) return;
    this.tickerId = setInterval(() => {
      this.processTick();
    }, TICK_INTERVAL_MS);
  }

  private stopTicker(): void {
    if (this.tickerId == null) return;
    clearInterval(this.tickerId);
    this.tickerId = null;
  }

  private processTick(now: number = Date.now()): void {
    const previous = this.active;
    if (!previous) {
      this.emitState(now);
      return;
    }

    // Followers only mirror state; the owner tab drives transitions.
    if (this.isFollower) {
      if (this.shouldTick()) this.startTicker();
      else this.stopTicker();
      this.emitState(now);
      return;
    }

    const { next: proposed, speak, chime } = dueAnnouncements(
      previous,
      this.settings,
      now,
      this.announcements,
      this.extraMilestones,
    );
    const justFinished =
      previous.status === "running" && proposed.status === "finished";

    let next = proposed;
    if (justFinished && next.sequence) {
      const finishedAt = next.finishedAt ?? now;
      const record = buildStepRecord(previous, finishedAt, false);
      let run = record ? appendStepRecord(next.sequence, record) : next.sequence;
      if (hasNextSequenceStep(run)) {
        const transitionMs = this.sequenceTransitionMs();
        const pendingNextAt =
          document.visibilityState === "hidden" || transitionMs <= 0
            ? null
            : now + transitionMs;
        run = { ...run, pendingNextAt };
      }
      next = { ...next, sequence: run };
    }

    if (next !== previous) {
      this.active = next;
      saveActive(next);

      if (justFinished) {
        this.engine.stopFocus();
        this.wakeLock.release();
        this.deferredFinish = null;
      }
    }

    const hidden = document.visibilityState === "hidden";
    if (speak.length > 0 || chime) {
      if (justFinished && hidden) {
        // Deliver the finish cue when the teacher actually returns to the tab.
        this.deferredFinish = {
          text: speak[0] ?? "",
          finishedAt: next.finishedAt,
        };
      } else {
        this.deliverAnnouncements(speak, chime, now, justFinished, next.finishedAt);
      }
    }

    if (justFinished) {
      if (isSequenceInterstitial(next)) {
        // No auto-return between steps; the countdown takes over.
        this.clearAutoReturnTimer();
      } else {
        this.stopTicker();
        this.scheduleAutoReturn(next, now, next.finishedAt ?? now);
        const notifyText =
          speak[0] ||
          (next.sequence
            ? "수업 리듬을 마쳤습니다."
            : resolveAnnouncements(next.presetId, next.plannedMs, this.announcements).finish);
        this.notifyHiddenFinish(notifyText);
      }
    }

    const current = this.active;
    if (
      current &&
      isSequenceInterstitial(current) &&
      current.sequence?.pendingNextAt != null &&
      now >= current.sequence.pendingNextAt
    ) {
      if (document.visibilityState !== "hidden") {
        this.advanceSequenceToNext(now);
        return;
      }
    }

    if (this.shouldTick()) this.startTicker();
    else this.stopTicker();
    this.emitState(now);
  }

  private clearAutoReturnTimer(): void {
    if (this.autoReturnTimer != null) {
      clearTimeout(this.autoReturnTimer);
      this.autoReturnTimer = null;
    }
  }

  /**
   * Schedules the optional return to Home after the final finish. `baseAt`
   * defaults to finishedAt; settings changes pass "now" so a newly enabled
   * countdown starts fresh while the teacher is on the Settings screen.
   */
  private scheduleAutoReturn(
    active: ActiveTimer | null,
    now: number,
    baseAt: number,
  ): void {
    this.clearAutoReturnTimer();
    if (!active || active.status !== "finished" || isSequenceInterstitial(active)) {
      return;
    }
    const seconds = this.settings.autoReturnSeconds;
    if (seconds <= 0) return;

    const dueAt = baseAt + seconds * 1000;
    const delay = dueAt - now;
    if (delay <= 0) {
      this.resetToHome();
      return;
    }

    const finishedAt = active.finishedAt;
    this.autoReturnTimer = setTimeout(() => {
      this.autoReturnTimer = null;
      const current = this.active;
      if (
        current &&
        current.status === "finished" &&
        !isSequenceInterstitial(current) &&
        current.finishedAt === finishedAt
      ) {
        this.resetToHome();
      }
    }, delay);
  }

  private flushDeferredFinish(now: number): void {
    const pending = this.deferredFinish;
    if (!pending) return;
    this.deferredFinish = null;
    if (!this.active || this.active.status !== "finished" || this.isFollower) return;

    const fallback = resolveAnnouncements(
      this.active.presetId,
      this.active.plannedMs,
      this.announcements,
    ).finish;
    const text = pending.text || fallback;
    this.deliverAnnouncements(
      [text],
      true,
      now,
      true,
      pending.finishedAt ?? this.active.finishedAt,
    );
  }

  private deliverAnnouncements(
    texts: readonly string[],
    chime: boolean,
    now: number,
    justFinished: boolean,
    finishedAt: number | null,
  ): void {
    const staleFinish =
      justFinished &&
      finishedAt != null &&
      now - finishedAt > FINISH_AUDIO_WINDOW_MS;
    const soundAllowed = !this.muted && !this.settings.examMode && !this.isFollower;
    const voiceAllowed =
      soundAllowed &&
      this.settings.voiceEnabled &&
      this.voiceStatus !== "unavailable";
    const chimeAllowed =
      chime &&
      justFinished &&
      !staleFinish &&
      soundAllowed &&
      this.settings.chimeEnabled;

    let chimeScheduled = false;
    for (const text of texts) {
      // Captions and screen-reader announcements always happen, even muted,
      // in exam mode, or without a Korean voice.
      this.emit("announcement", { text });
      if (staleFinish || !voiceAllowed) continue;

      this.speechPreviewActive = false;
      const wantsChime = chimeAllowed && !chimeScheduled;
      if (wantsChime) chimeScheduled = true;

      // Duck the focus bed before speaking; onEnd (or the fallback timer in
      // SpeechService) restores it and plays the chime after the voice.
      let duckedHere = false;
      if (this.engine.isFocusActive()) {
        this.engine.duckFocus(true);
        duckedHere = true;
      }
      const restoreAndChime = (): void => {
        if (duckedHere) {
          duckedHere = false;
          this.engine.duckFocus(false);
        }
        if (wantsChime) this.engine.playChime(this.settings.chimePattern);
      };

      const ok = this.speech.speak(
        text,
        this.settings.voiceRate,
        this.settings.preferredVoiceURI,
        {
          volume: this.settings.speechVolume / 100,
          onEnd: restoreAndChime,
        },
      );
      if (!ok) restoreAndChime();
    }

    if (chimeAllowed && !chimeScheduled) {
      this.engine.playChime(this.settings.chimePattern);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* State emission                                                         */
  /* ---------------------------------------------------------------------- */

  private stateSignature(now: number): string {
    const active = this.active;
    const secondsLeft = active
      ? Math.ceil(remainingMs(active, now) / 1000)
      : -1;
    const run = active?.sequence;
    let sequenceSignature = "";
    if (run) {
      let countdown = "";
      if (
        active?.status === "finished" &&
        hasNextSequenceStep(run) &&
        run.pendingNextAt != null
      ) {
        countdown = String(Math.max(0, Math.ceil((run.pendingNextAt - now) / 1000)));
      }
      sequenceSignature = [
        run.runId,
        run.stepIndex,
        run.repeatIndex ?? 0,
        run.steps.length,
        run.pendingNextAt ?? "",
        countdown,
        run.completedSteps?.length ?? 0,
      ].join(":");
    }
    return [
      active?.status ?? "idle",
      active?.presetId ?? "",
      active?.label ?? "",
      active?.kind ?? "",
      active?.plannedMs ?? 0,
      active?.fired.join("+") ?? "",
      active?.stats?.extendedMs ?? 0,
      active?.stats?.reducedMs ?? 0,
      secondsLeft,
      this.muted ? "muted" : "sound",
      this.settings.examMode ? "exam" : "normal",
      this.settings.autoReturnSeconds,
      this.settings.sequenceTransitionSeconds,
      this.screenLocked ? "locked" : "unlocked",
      this.isFollower ? "follower" : "owner",
      this.fullscreenSupported ? "fs-on" : "fs-off",
      this.fullscreenActive ? "fullscreen" : "windowed",
      sequenceSignature,
      this.canInstall ? "installable" : "not-installable",
      this.isStandalone ? "standalone" : "browser",
    ].join("|");
  }

  private emitState(now: number = Date.now(), force = false): void {
    const signature = this.stateSignature(now);
    if (!force && signature === this.lastStateSignature) return;
    this.lastStateSignature = signature;
    this.updateDocumentTitle(now);
    this.emit("state");
  }

  updateDocumentTitle(now: number = Date.now()): void {
    const appName = "말하는 교실 타이머";
    if (this.route === "settings") {
      document.title = `설정 — ${appName}`;
      return;
    }
    if (!this.active || this.route !== "timer") {
      document.title = appName;
      return;
    }
    const active = this.active;
    if (isSequenceInterstitial(active) && active.sequence) {
      const next = getNextSequenceStep(active.sequence);
      const pendingAt = active.sequence.pendingNextAt;
      const sec = pendingAt != null ? Math.max(0, Math.ceil((pendingAt - now) / 1000)) : 3;
      document.title =
        pendingAt != null
          ? `다음: ${next?.label ?? "다음 단계"} · ${sec}초 뒤 — ${appName}`
          : `다음: ${next?.label ?? "다음 단계"} — ${appName}`;
      return;
    }
    const remaining = formatRemaining(remainingMs(active, now));
    if (active.status === "finished") {
      if (active.sequence) {
        document.title = `수업 리듬 완료 · ${active.sequence.templateLabel} — ${appName}`;
      } else {
        document.title = `종료 · ${active.label} — ${appName}`;
      }
    } else if (active.status === "paused") {
      document.title = `일시정지 ${remaining} · ${active.label} — ${appName}`;
    } else {
      document.title = `${remaining} · ${active.label} — ${appName}`;
    }
  }
}
