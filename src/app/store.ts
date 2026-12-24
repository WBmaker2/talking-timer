import { AudioEngine } from "../audio/engine";
import { SpeechService, type VoiceStatus } from "../audio/speech";
import {
  getBuiltInPreset,
  isBuiltInPresetId,
  resolveAnnouncements,
} from "../domain/presets";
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
import type {
  ActiveTimer,
  BuiltInPresetId,
  CustomPreset,
  RecentPreset,
  Settings,
  TimerPreset,
  Theme,
} from "../domain/types";
import {
  isFullscreenActive,
  isFullscreenSupported,
  onFullscreenChange,
  toggleFullscreen,
} from "../platform/fullscreen";
import {
  WakeLockManager,
  isWakeLockSupported,
} from "../platform/wake-lock";
import {
  DEFAULT_SETTINGS,
  addRecent,
  clearActive,
  loadActiveForBoot,
  loadRecent,
  loadSettings,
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
  muted: boolean;
  voiceStatus: VoiceStatus;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  wakeLockSupported: boolean;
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
};

const FINISH_AUDIO_WINDOW_MS = 30_000;
const TICK_INTERVAL_MS = 250;

export function parseRoute(hash: string): Route {
  const cleaned = hash
    .replace(/^#\/?/, "")
    .split(/[?&]/)[0]
    ?.toLowerCase();
  if (cleaned === "timer" || cleaned === "settings") return cleaned;
  return "home";
}

/**
 * Central application store: owns timer state, storage persistence, tick
 * scheduling, and the browser services (speech, Web Audio, wake lock,
 * fullscreen). Views subscribe to events and never mutate state directly.
 */
export class TalkingTimerApp {
  readonly engine = new AudioEngine();
  readonly speech = new SpeechService();
  private readonly wakeLock = new WakeLockManager();

  settings: Settings;
  active: ActiveTimer | null;
  recent: RecentPreset[];
  muted = false;
  route: Route;
  voiceStatus: VoiceStatus;
  fullscreenSupported: boolean;
  fullscreenActive: boolean;
  wakeLockSupported: boolean;

  private readonly listeners = new Map<
    keyof EventMap,
    Set<(...args: unknown[]) => void>
  >();

  private tickerId: ReturnType<typeof setInterval> | null = null;
  private lastStateSignature = "";
  private deferredFinish: { text: string; finishedAt: number | null } | null = null;
  private focusPendingGesture = false;
  private wakeLockToastShown = false;
  private mediaQuery: MediaQueryList | null = null;

  constructor() {
    const now = Date.now();
    this.settings = loadSettings();
    this.recent = loadRecent();
    this.active = loadActiveForBoot(now);
    this.voiceStatus = this.speech.getStatus();
    this.fullscreenSupported = isFullscreenSupported();
    this.fullscreenActive = this.fullscreenSupported && isFullscreenActive();
    this.wakeLockSupported = isWakeLockSupported();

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
      muted: this.muted,
      voiceStatus: this.voiceStatus,
      fullscreenSupported: this.fullscreenSupported,
      fullscreenActive: this.fullscreenActive,
      wakeLockSupported: this.wakeLockSupported,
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

  private syncFocusSound(): void {
    const type = this.settings.focusSound;
    if (
      type === "none" ||
      this.active?.status !== "running" ||
      this.muted ||
      document.visibilityState === "hidden"
    ) {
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
  /* Lifecycle                                                              */
  /* ---------------------------------------------------------------------- */

  /** Called once by main.ts after the first view has been mounted. */
  afterMount(): void {
    const now = Date.now();
    this.lastStateSignature = "";
    if (this.active) {
      if (this.active.status === "running") this.focusPendingGesture = true;
      this.processTick(now);
      if (this.active?.status === "running") this.startTicker();
    }
    this.emitState(now, true);
  }

  private handleVisibilityChange(): void {
    const now = Date.now();
    if (document.visibilityState === "hidden") {
      this.engine.pageHidden();
      if (this.active?.status === "running") this.wakeLock.release();
      return;
    }

    this.processTick(now);
    this.flushDeferredFinish(now);
    if (this.active?.status === "running") {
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
    this.unlockAudio();
    const active = startTimer(preset, now);
    this.active = active;
    this.deferredFinish = null;
    this.focusPendingGesture = false;

    const minutes =
      active.presetId === "custom"
        ? normalizeMinutes(recentMinutes)
        : getBuiltInPreset(active.presetId).minutes;
    this.recent = addRecent(this.recent, {
      presetId: active.presetId,
      minutes,
      usedAt: now,
    });
    saveActive(active);
    saveRecent(this.recent);

    this.lastStateSignature = "";
    this.navigate("timer", { push: true });

    // Evaluate immediately and synchronously inside the click/keydown gesture:
    // this both paints 03:00 without a tick delay and lets iOS start TTS.
    this.processTick(now);
    this.startTicker();
    this.syncFocusSound();
    this.syncWakeLock();
  }

  togglePrimary(): void {
    if (!this.active) return;
    if (this.active.status === "finished") {
      this.restart();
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
    this.speech.cancel();
    this.engine.stopFocus();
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

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.muted) {
      this.speech.cancel();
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
    }

    this.applyDocumentSettings();

    if (this.active?.status === "running") {
      const focusChanged =
        previous.focusSound !== next.focusSound ||
        previous.focusVolume !== next.focusVolume;
      if (focusChanged) {
        this.unlockAudio();
        this.syncFocusSound();
      }
    }

    if (
      previous.wakeLock !== next.wakeLock ||
      previous.theme !== next.theme ||
      this.active?.status === "running"
    ) {
      this.syncWakeLock();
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
    this.emit("toast", "설정을 처음 값으로 되돌렸어요.");
    this.emitState(Date.now(), true);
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

  private startTicker(): void {
    if (this.tickerId != null || this.active?.status !== "running") return;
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

    const { next, speak, chime } = dueAnnouncements(
      previous,
      this.settings,
      now,
    );
    const justFinished =
      previous.status === "running" && next.status === "finished";

    if (next !== previous) {
      this.active = next;
      saveActive(next);

      if (justFinished) {
        this.stopTicker();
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

    this.emitState(now);
  }

  private flushDeferredFinish(now: number): void {
    const pending = this.deferredFinish;
    if (!pending) return;
    this.deferredFinish = null;
    if (!this.active || this.active.status !== "finished") return;

    const fallback = resolveAnnouncements(
      this.active.presetId,
      this.active.plannedMs,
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

    for (const text of texts) {
      // Captions and screen-reader announcements always happen, even muted.
      this.emit("announcement", { text });
      if (
        !staleFinish &&
        this.settings.voiceEnabled &&
        !this.muted &&
        // "checking" is allowed through: speak() re-checks getVoices() so a
        // click right after page load can still use freshly loaded voices.
        this.voiceStatus !== "unavailable"
      ) {
        this.speech.speak(text, this.settings.voiceRate);
      }
    }

    if (chime && justFinished && !staleFinish && this.settings.chimeEnabled && !this.muted) {
      this.engine.playChime();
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
    return [
      active?.status ?? "idle",
      active?.presetId ?? "",
      active?.label ?? "",
      active?.kind ?? "",
      active?.plannedMs ?? 0,
      active?.fired.join("+") ?? "",
      secondsLeft,
      this.muted ? "muted" : "sound",
      this.fullscreenSupported ? "fs-on" : "fs-off",
      this.fullscreenActive ? "fullscreen" : "windowed",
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
    const remaining = formatRemaining(remainingMs(this.active, now));
    if (this.active.status === "finished") {
      document.title = `종료 · ${this.active.label} — ${appName}`;
    } else if (this.active.status === "paused") {
      document.title = `일시정지 ${remaining} · ${this.active.label} — ${appName}`;
    } else {
      document.title = `${remaining} · ${this.active.label} — ${appName}`;
    }
  }
}
