import { AudioEngine } from "../audio/engine";
import { SpeechService, type VoiceStatus } from "../audio/speech";
import {
  getBuiltInPreset,
  isBuiltInPresetId,
  resolveAnnouncements,
} from "../domain/presets";
import {
  MAX_USER_SEQUENCES,
  SEQUENCE_TRANSITION_MS,
  findBuiltInSequence,
  getNextSequenceStep,
  getSequenceTemplate,
  hasNextSequenceStep,
  isSequenceInterstitial,
  sanitizeUserSequenceTemplate,
  sanitizeUserSequences,
  startSequence as createSequenceSession,
  startSequenceStep,
  startSequenceWithSteps,
} from "../domain/sequences";
import { formatRemainingForSpeech } from "../domain/time-speech";
import {
  MAX_MINUTES,
  MINUTE_MS,
  addOneMinute,
  dueAnnouncements,
  formatRemaining,
  normalizeMinutes,
  pauseTimer,
  remainingMs,
  resumeTimer,
  startTimer,
} from "../domain/timer";
import {
  cloneAnnouncementOverrides,
  libraryFilename,
  mergeAnnouncementOverrides,
  parseLibraryJson,
  sanitizeAnnouncementOverrides,
  serializeLibraryExport,
  type LibraryImportResult,
  type LibraryImportSuccess,
} from "../domain/library";
import { MAX_ANNOUNCEMENT_LENGTH } from "../domain/presets";
import type {
  ActiveTimer,
  AnnouncementField,
  AnnouncementOverrides,
  BuiltInPresetId,
  CustomPreset,
  RecentPreset,
  SequenceTemplate,
  Settings,
  Theme,
  TimerPreset,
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
  loadUserSequences,
  saveAnnouncementOverrides,
  saveUserSequences,
} from "../storage/library";
import {
  DEFAULT_SETTINGS,
  addRecent,
  clearActive,
  loadActiveForBoot,
  loadRecent,
  loadSettings,
  migrateV1Storage,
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
  muted: boolean;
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
 * wake lock, fullscreen, install prompt). Views subscribe to events and never
 * mutate state directly.
 */
export class TalkingTimerApp {
  readonly engine = new AudioEngine();
  readonly speech = new SpeechService();
  readonly install = new InstallManager();
  private readonly wakeLock = new WakeLockManager();

  settings: Settings;
  active: ActiveTimer | null;
  recent: RecentPreset[];
  announcements: AnnouncementOverrides;
  userSequences: SequenceTemplate[];
  muted = false;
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

  constructor() {
    const now = Date.now();
    migrateV1Storage(now);
    this.settings = loadSettings();
    this.recent = loadRecent();
    this.announcements = loadAnnouncementOverrides();
    this.userSequences = loadUserSequences();
    this.active = loadActiveForBoot(now);
    this.voiceStatus = this.speech.getStatus();
    this.fullscreenSupported = isFullscreenSupported();
    this.fullscreenActive = this.fullscreenSupported && isFullscreenActive();
    this.wakeLockSupported = isWakeLockSupported();
    this.canInstall = this.install.canInstall();
    this.isStandalone = this.install.isStandalone();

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
      muted: this.muted,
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

  private applyDocumentSettings(): void {
    const root = document.documentElement;
    root.dataset.theme = this.settings.theme;
    const reduceMotion =
      this.settings.reducedMotion || this.prefersReducedMotion();
    root.classList.toggle("reduce-motion", reduceMotion);
    root.dataset.reduceMotion = String(reduceMotion);

    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (meta) meta.content = THEME_COLORS[this.settings.theme];
  }

  private watchMediaPreferences(): void {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.mediaQuery = query;
    const onChange = (): void => {
      this.applyDocumentSettings();
    };
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onChange);
    } else if (typeof query.addListener === "function") {
      query.addListener(onChange);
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

  private handleUserGesture(): void {
    if (this.active?.status !== "running") return;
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

  /* ---------------------------------------------------------------------- */
  /* Sound previews                                                         */
  /* ---------------------------------------------------------------------- */

  previewSpeech(): boolean {
    const ok = this.speech.speak(
      SPEECH_PREVIEW_TEXT,
      this.settings.voiceRate,
      this.settings.preferredVoiceURI,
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
      this.speech.cancel();
      this.speechPreviewActive = false;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Lifecycle                                                              */
  /* ---------------------------------------------------------------------- */

  /** Called once by main.ts after the first view has been mounted. */
  afterMount(): void {
    const now = Date.now();
    this.lastStateSignature = "";
    if (this.active) {
      if (this.active.status === "running") this.focusPendingGesture = true;
      this.processTick(now);

      let current = this.active;
      if (current && isSequenceInterstitial(current) && current.sequence) {
        // Re-arm the 3-second interstitial from "now" so reloading never
        // cascades through old timestamps.
        const rearmed: ActiveTimer = {
          ...current,
          sequence: { ...current.sequence, pendingNextAt: now + SEQUENCE_TRANSITION_MS },
        };
        this.active = rearmed;
        saveActive(rearmed);
        this.lastStateSignature = "";
        this.startTicker();
        current = rearmed;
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
      // Coming back to a finished step always re-arms a fresh 3-second
      // countdown; nothing advances automatically while hidden.
      const rearmed: ActiveTimer = {
        ...current,
        sequence: { ...current.sequence, pendingNextAt: now + SEQUENCE_TRANSITION_MS },
      };
      this.active = rearmed;
      saveActive(rearmed);
      this.lastStateSignature = "";
      this.startTicker();
      this.emitState(now, true);
      current = rearmed;
    }

    this.flushDeferredFinish(now);

    current = this.active;
    if (current?.status === "running") {
      this.startTicker();
      void this.engine.unlock();
      this.syncFocusSound();
      this.syncWakeLock();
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

  startRecent(entry: RecentPreset): void {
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
    this.active = active;
    this.deferredFinish = null;
    this.focusPendingGesture = false;

    if (recentEntry) {
      this.recent = addRecent(this.recent, recentEntry);
      saveRecent(this.recent);
    }
    saveActive(active);

    this.lastStateSignature = "";
    this.navigate("timer", { push: true });

    // Evaluate immediately and synchronously inside the click/keydown gesture:
    // this both paints 03:00 without a tick delay and lets iOS start TTS.
    this.processTick(now);
    this.startTicker();
    this.syncFocusSound();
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
    const now = Date.now();
    const paused = pauseTimer(this.active, now);
    if (paused === this.active) {
      // Time already ran out; let the tick deliver the finish announcement.
      this.processTick(now);
      return;
    }

    this.active = paused;
    saveActive(paused);
    this.stopTicker();
    this.speech.cancel();
    this.speechPreviewActive = false;
    this.engine.stopFocus();
    this.wakeLock.release();
    this.emitState(now, true);
  }

  resume(): void {
    if (!this.active || this.active.status !== "paused") return;
    const now = Date.now();
    this.active = resumeTimer(this.active, now);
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

  addMinute(): boolean {
    if (!this.active) return false;
    const now = Date.now();
    const next = addOneMinute(this.active, now);
    if (next === this.active) {
      if (this.active.status !== "finished") {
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

    const presetId = this.active.presetId;
    if (presetId === "custom") {
      const minutes = normalizeMinutes(
        Math.round(this.active.plannedMs / MINUTE_MS),
      );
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
    this.speech.cancel();
    this.speechPreviewActive = false;
    this.engine.stopFocus();
    this.engine.stopPreview();
    this.wakeLock.release();
    this.deferredFinish = null;
    this.focusPendingGesture = false;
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
    const next = startSequenceStep(run, run.stepIndex + 1, now);

    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = next;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(next);

    this.processTick(now);
    this.startTicker();
    this.syncFocusSound();
    this.syncWakeLock();
  }

  /** Skips the current running/paused step immediately without finish cues. */
  skipSequenceStep(): void {
    const current = this.active;
    if (
      !current?.sequence ||
      (current.status !== "running" && current.status !== "paused")
    ) {
      return;
    }
    const now = Date.now();
    const run = current.sequence;

    if (!hasNextSequenceStep(run)) {
      this.finishSequenceBySkip(now);
      return;
    }

    const next = startSequenceStep(run, run.stepIndex + 1, now);
    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = next;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(next);

    this.processTick(now);
    this.startTicker();
    this.syncFocusSound();
    this.syncWakeLock();
  }

  private finishSequenceBySkip(now: number): void {
    const current = this.active;
    if (!current?.sequence) return;
    this.stopTicker();
    this.clearAutoReturnTimer();
    this.speech.cancel();
    this.speechPreviewActive = false;
    this.engine.stopFocus();
    this.wakeLock.release();
    this.deferredFinish = null;

    const finished: ActiveTimer = {
      ...current,
      status: "finished",
      endsAt: null,
      remainingMs: null,
      finishedAt: now,
      sequence: { ...current.sequence, pendingNextAt: null },
    };
    this.active = finished;
    this.lastStateSignature = "";
    saveActive(finished);

    this.deliverAnnouncements(["수업 리듬을 마쳤습니다."], false, now, false, null);
    this.emitState(now, true);
    this.scheduleAutoReturn(finished, now, now);
  }

  /** Confirmed by the view before calling; restarts the previous step fresh. */
  goToPreviousSequenceStep(): void {
    const current = this.active;
    if (
      !current?.sequence ||
      current.sequence.stepIndex <= 0 ||
      (current.status !== "running" && current.status !== "paused")
    ) {
      return;
    }
    const now = Date.now();
    const previous = startSequenceStep(
      current.sequence,
      current.sequence.stepIndex - 1,
      now,
    );
    this.clearAutoReturnTimer();
    this.unlockAudio();
    this.active = previous;
    this.deferredFinish = null;
    this.lastStateSignature = "";
    saveActive(previous);

    this.processTick(now);
    this.startTicker();
    this.syncFocusSound();
    this.syncWakeLock();
  }

  /* ---------------------------------------------------------------------- */
  /* On-demand remaining time                                               */
  /* ---------------------------------------------------------------------- */

  announceRemaining(): void {
    const active = this.active;
    if (!active) return;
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
      this.speech.cancel();
      this.speechPreviewActive = false;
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
    presetId: BuiltInPresetId,
    field: AnnouncementField,
    rawValue: string | null,
  ): boolean {
    const preset = getBuiltInPreset(presetId);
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
      const defaultTemplate = preset.announcements[field];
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

  resetAnnouncementOverride(presetId: BuiltInPresetId): void {
    const next = cloneAnnouncementOverrides(this.announcements);
    delete next[presetId];
    this.announcements = sanitizeAnnouncementOverrides(next);
    saveAnnouncementOverrides(this.announcements);
    this.emitState(Date.now(), true);
  }

  createLibraryExport(): { filename: string; content: string } {
    const now = Date.now();
    return {
      filename: libraryFilename(now),
      content: serializeLibraryExport(
        this.announcements,
        this.userSequences,
        now,
      ),
    };
  }

  previewLibraryImport(text: string): LibraryImportResult {
    return parseLibraryJson(text, this.userSequences);
  }

  applyLibraryImport(result: LibraryImportSuccess): void {
    this.announcements = mergeAnnouncementOverrides(
      this.announcements,
      result.overrides,
    );
    this.userSequences = sanitizeUserSequences(result.sequences);
    saveAnnouncementOverrides(this.announcements);
    saveUserSequences(this.userSequences);
    this.emit("toast", "가져왔어요.");
    this.emitState(Date.now(), true);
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
  /* Settings                                                               */
  /* ---------------------------------------------------------------------- */

  updateSettings(patch: Partial<Settings>): void {
    const previous = this.settings;
    const next = sanitizeSettings({ ...previous, ...patch });
    this.settings = next;
    saveSettings(next);

    if (previous.voiceEnabled && !next.voiceEnabled) {
      this.speech.cancel();
      this.speechPreviewActive = false;
    }
    if (!previous.examMode && next.examMode) {
      this.speech.cancel();
      this.speechPreviewActive = false;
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

    const { next: proposed, speak, chime } = dueAnnouncements(
      previous,
      this.settings,
      now,
      this.announcements,
    );
    const justFinished =
      previous.status === "running" && proposed.status === "finished";

    let next = proposed;
    if (justFinished && next.sequence && hasNextSequenceStep(next.sequence)) {
      const pendingNextAt =
        document.visibilityState === "hidden"
          ? null
          : now + SEQUENCE_TRANSITION_MS;
      next = {
        ...next,
        sequence: { ...next.sequence, pendingNextAt },
      };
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

    if (speak.length > 0 || chime) {
      const hidden = document.visibilityState === "hidden";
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
        // No auto-return between steps; the 3-second countdown takes over.
        this.clearAutoReturnTimer();
      } else {
        this.stopTicker();
        this.scheduleAutoReturn(next, now, next.finishedAt ?? now);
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
    if (!this.active || this.active.status !== "finished") return;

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
    const soundAllowed = !this.muted && !this.settings.examMode;

    for (const text of texts) {
      // Captions and screen-reader announcements always happen, even muted,
      // in exam mode, or without a Korean voice.
      this.emit("announcement", { text });
      if (
        !staleFinish &&
        soundAllowed &&
        this.settings.voiceEnabled &&
        this.voiceStatus !== "unavailable"
      ) {
        this.speechPreviewActive = false;
        this.speech.speak(text, this.settings.voiceRate, this.settings.preferredVoiceURI);
      }
    }

    if (
      chime &&
      justFinished &&
      !staleFinish &&
      soundAllowed &&
      this.settings.chimeEnabled
    ) {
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
        run.steps.length,
        run.pendingNextAt ?? "",
        countdown,
      ].join(":");
    }
    return [
      active?.status ?? "idle",
      active?.presetId ?? "",
      active?.label ?? "",
      active?.kind ?? "",
      active?.plannedMs ?? 0,
      active?.fired.join("+") ?? "",
      secondsLeft,
      this.muted ? "muted" : "sound",
      this.settings.examMode ? "exam" : "normal",
      this.settings.autoReturnSeconds,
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
      document.title = `다음: ${next?.label ?? "다음 단계"} · ${sec}초 뒤 — ${appName}`;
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
