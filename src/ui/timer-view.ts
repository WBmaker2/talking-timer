import type { ConfirmDialog } from "./confirm-dialog";
import type { TalkingTimerApp } from "../app/store";
import {
  getNextSequenceStep,
  getPreviousOccurrence,
  isSequenceInterstitial,
  sequenceRemainingMs,
  stepRepeat,
  summarizeRun,
} from "../domain/sequences";
import {
  formatEndClock,
  formatRemaining,
  progressRatio,
  remainingMs,
} from "../domain/timer";
import type { TimerKind } from "../domain/types";
import { escapeHtml } from "./html";
import { icon, type IconName } from "./icons";
import { brandMarkup, voiceNoticeMarkup } from "./partials";

function setText(element: HTMLElement | null, value: string): void {
  if (element && element.textContent !== value) element.textContent = value;
}

function setIcon(element: HTMLElement, name: IconName): void {
  if (element.dataset.icon === name && element.firstElementChild) return;
  element.dataset.icon = name;
  const svg = element.firstElementChild;
  if (svg) svg.outerHTML = icon(name);
  else element.innerHTML = icon(name);
}

/** "2분 5초" / "45초" / "0초" for the completion summary. */
export function formatSummaryDuration(ms: number): string {
  const totalSec = Number.isFinite(ms) && ms > 0 ? Math.round(ms / 1000) : 0;
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes}분`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}초`);
  return parts.join(" ");
}

interface BadgeInfo {
  text: string;
  icon: IconName;
  detail: string;
  state: string;
  tone: string;
}

function statusBadge(
  status: "running" | "paused" | "finished",
  kind: TimerKind,
): BadgeInfo {
  if (status === "paused") {
    return {
      text: "일시정지됨",
      icon: "pause",
      detail: "남은 시간이 멈춰 있어요",
      state: "paused",
      tone: "paused",
    };
  }
  if (status === "finished") {
    return {
      text: "종료",
      icon: "flag",
      detail: "타이머가 끝났습니다",
      state: "finished",
      tone: "finished",
    };
  }
  if (kind === "break") {
    return {
      text: "휴식 중",
      icon: "break",
      detail: "휴식 타이머",
      state: "running",
      tone: "break",
    };
  }
  return {
    text: "집중 중",
    icon: "focus",
    detail: "집중 타이머",
    state: "running",
    tone: "focus",
  };
}

export async function requestTimerReset(
  app: TalkingTimerApp,
  confirmDialog: ConfirmDialog,
  opener?: HTMLElement,
): Promise<void> {
  const active = app.active;
  if (!active) return;

  const interstitial = isSequenceInterstitial(active);
  if (active.status === "finished" && !interstitial) {
    app.goHomeFromFinished();
    return;
  }

  let title = "타이머를 그만둘까요?";
  let message = "지금까지 진행한 시간은 사라져요. 홈으로 돌아갑니다.";
  if (interstitial) {
    title = "수업 리듬을 그만둘까요?";
    message = "다음 단계로 넘어가지 않고 홈으로 돌아갑니다.";
  } else if (active.sequence) {
    title = "수업 리듬을 그만둘까요?";
    message = "지금 진행 중인 수업 리듬을 멈추고 홈으로 돌아갑니다.";
  }

  const confirmed = await confirmDialog.open(
    {
      title,
      message,
      confirmLabel: "그만두기",
      cancelLabel: "계속하기",
      tone: "danger",
    },
    opener,
  );
  if (confirmed) app.resetToHome();
}

/** Shared by the button in TimerView and the `[` keyboard shortcut. */
export async function requestSequencePreviousStep(
  app: TalkingTimerApp,
  confirmDialog: ConfirmDialog,
  opener?: HTMLElement,
): Promise<void> {
  const active = app.active;
  const run = active?.sequence;
  if (!run || active?.status === "finished") return;
  if (run.stepIndex <= 0 && (run.repeatIndex ?? 0) <= 0) return;

  // The label of the occurrence we would return to.
  const previous = getPreviousOccurrence(run);
  if (!previous) return;
  const previousStep = run.steps[previous.stepIndex];
  if (!previousStep) return;
  const previousRepeat = stepRepeat(previousStep);
  const repeatText =
    previousRepeat > 1
      ? ` ${previous.repeatIndex + 1}/${previousRepeat}번째 반복`
      : "";

  const confirmed = await confirmDialog.open(
    {
      title: "이전 단계를 처음부터 다시 시작할까요?",
      message: `“${previousStep.label}”${repeatText} 단계로 돌아갑니다. 지금 단계의 남은 시간은 사라져요.`,
      confirmLabel: "이전 단계",
      cancelLabel: "계속하기",
      tone: "danger",
    },
    opener,
  );
  if (confirmed) app.goToPreviousSequenceStep();
}

const UNLOCK_HOLD_MS = 1500;

export class TimerView {
  private readonly abort = new AbortController();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly page: HTMLElement;
  private readonly topbar: HTMLElement;
  private readonly timerMain: HTMLElement;
  private readonly kickerEl: HTMLElement;
  private readonly presetLabel: HTMLElement;
  private readonly muteButton: HTMLButtonElement;
  private readonly muteIcon: HTMLElement;
  private readonly muteLabel: HTMLElement;
  private readonly fullscreenButton: HTMLButtonElement;
  private readonly fullscreenIcon: HTMLElement;
  private readonly fullscreenLabel: HTMLElement;
  private readonly lockButton: HTMLButtonElement;
  private readonly statusBadgeEl: HTMLElement;
  private readonly statusIconEl: HTMLElement;
  private readonly statusTextEl: HTMLElement;
  private readonly statusDetailEl: HTMLElement;
  private readonly examBadgeEl: HTMLElement;
  private readonly listenButton: HTMLButtonElement;
  private readonly sequenceToolbar: HTMLElement;
  private readonly prevStepButton: HTMLButtonElement;
  private readonly skipStepButton: HTMLButtonElement;
  private readonly skipStepLabel: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly pausedBadgeEl: HTMLElement;
  private readonly finishHeadlineEl: HTMLElement;
  private readonly finishHeadlineTitleEl: HTMLElement;
  private readonly interstitialCountdownEl: HTMLElement;
  private readonly autoReturnNoteEl: HTMLElement;
  private readonly ledgerPlannedEl: HTMLElement;
  private readonly ledgerEndEl: HTMLElement;
  private readonly ledgerPercentEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly progressFillEl: HTMLElement;
  private readonly progressCaptionEl: HTMLElement;
  private readonly progressTotalEl: HTMLElement;
  private readonly sequenceTotalEl: HTMLElement;
  private readonly finishSummaryEl: HTMLElement;
  private readonly controlsEl: HTMLElement;
  private readonly primaryButton: HTMLButtonElement;
  private readonly primaryIconEl: HTMLElement;
  private readonly primaryLabelEl: HTMLElement;
  private readonly subButton: HTMLButtonElement;
  private readonly addButton: HTMLButtonElement;
  private readonly addFiveButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly resetLabelEl: HTMLElement;
  private readonly extend1Button: HTMLButtonElement;
  private readonly extend5Button: HTMLButtonElement;
  private readonly restartButton: HTMLButtonElement;
  private readonly homeButton: HTMLButtonElement;
  private readonly lockOverlay: HTMLElement;
  private readonly unlockButton: HTMLButtonElement;
  private readonly unlockLabelEl: HTMLElement;
  private readonly unlockProgressEl: HTMLElement;
  private readonly hintSpaceEl: HTMLElement;
  private readonly hintAddEl: HTMLElement;
  private readonly hintResetLabelEl: HTMLElement;

  private lastRatio = -1;
  private lastPhase = "";
  private lastSummaryHtml = "";
  private lastLocked = false;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly app: TalkingTimerApp,
    private readonly container: HTMLElement,
    private readonly confirmDialog: ConfirmDialog,
  ) {
    this.container.innerHTML = this.template();
    this.page = this.query(".page--timer");
    this.topbar = this.query(".topbar--timer");
    this.timerMain = this.query(".timer-main");
    this.kickerEl = this.query("#timer-kicker");
    this.presetLabel = this.query("#timer-preset-label");
    this.muteButton = this.query<HTMLButtonElement>("#mute-btn");
    this.muteIcon = this.query("#mute-icon");
    this.muteLabel = this.query("#mute-label");
    this.fullscreenButton = this.query<HTMLButtonElement>("#fullscreen-btn");
    this.fullscreenIcon = this.query("#fullscreen-icon");
    this.fullscreenLabel = this.query("#fullscreen-label");
    this.lockButton = this.query<HTMLButtonElement>("#lock-screen-btn");
    this.statusBadgeEl = this.query("#timer-status-badge");
    this.statusIconEl = this.query("#timer-status-icon");
    this.statusTextEl = this.query("#timer-status-text");
    this.statusDetailEl = this.query("#timer-status-detail");
    this.examBadgeEl = this.query("#exam-badge");
    this.listenButton = this.query<HTMLButtonElement>("#listen-btn");
    this.sequenceToolbar = this.query("#sequence-toolbar");
    this.prevStepButton = this.query<HTMLButtonElement>("#prev-step-btn");
    this.skipStepButton = this.query<HTMLButtonElement>("#skip-step-btn");
    this.skipStepLabel = this.query("#skip-step-label");
    this.timeEl = this.query("#timer-time");
    this.pausedBadgeEl = this.query("#paused-badge");
    this.finishHeadlineEl = this.query("#finish-headline");
    this.finishHeadlineTitleEl = this.query("#finish-headline-title");
    this.interstitialCountdownEl = this.query("#interstitial-countdown");
    this.autoReturnNoteEl = this.query("#auto-return-note");
    this.ledgerPlannedEl = this.query("#ledger-planned");
    this.ledgerEndEl = this.query("#ledger-end");
    this.ledgerPercentEl = this.query("#ledger-percent");
    this.progressEl = this.query("#timer-progress");
    this.progressFillEl = this.query("#progress-fill");
    this.progressCaptionEl = this.query("#progress-caption");
    this.progressTotalEl = this.query("#progress-total");
    this.sequenceTotalEl = this.query("#sequence-total");
    this.finishSummaryEl = this.query("#finish-summary");
    this.controlsEl = this.query("#timer-controls");
    this.primaryButton = this.query<HTMLButtonElement>("#primary-time-btn");
    this.primaryIconEl = this.query("#primary-time-icon");
    this.primaryLabelEl = this.query("#primary-time-label");
    this.subButton = this.query<HTMLButtonElement>("#sub-minute-btn");
    this.addButton = this.query<HTMLButtonElement>("#add-minute-btn");
    this.addFiveButton = this.query<HTMLButtonElement>("#add-five-btn");
    this.resetButton = this.query<HTMLButtonElement>("#reset-timer-btn");
    this.resetLabelEl = this.query("#reset-timer-label");
    this.extend1Button = this.query<HTMLButtonElement>("#extend-1-btn");
    this.extend5Button = this.query<HTMLButtonElement>("#extend-5-btn");
    this.restartButton = this.query<HTMLButtonElement>("#restart-btn");
    this.homeButton = this.query<HTMLButtonElement>("#home-from-finished-btn");
    this.lockOverlay = this.query("#lock-overlay");
    this.unlockButton = this.query<HTMLButtonElement>("#unlock-screen-btn");
    this.unlockLabelEl = this.query("#unlock-label");
    this.unlockProgressEl = this.query("#unlock-progress");
    this.hintSpaceEl = this.query("#hint-space");
    this.hintAddEl = this.query("#hint-add");
    this.hintResetLabelEl = this.query("#hint-reset-label");

    this.bind();
    this.update();
    this.unsubscribers.push(this.app.on("state", () => this.update()));
  }

  destroy(): void {
    this.cancelHold();
    this.abort.abort();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.unsubscribers.length = 0;
  }

  private query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.container.querySelector<T>(selector);
    if (!element) throw new Error(`Timer view is missing ${selector}`);
    return element;
  }

  private template(): string {
    return (
      `<div class="page page--timer" data-status="running" data-kind="focus" data-exam="false">` +
      `<header class="topbar topbar--timer">` +
      `<div class="timer-heading-group">` +
      brandMarkup("brand-mark--small") +
      `<div class="timer-title-wrap">` +
      `<span class="brand-kicker" id="timer-kicker">말하는 교실 타이머</span>` +
      `<h1 class="timer-preset-label" id="timer-preset-label"></h1>` +
      `</div>` +
      `</div>` +
      `<div class="topbar__actions">` +
      `<button type="button" class="btn btn--top btn--iconlabel" id="mute-btn">` +
      `<span class="btn__icon" id="mute-icon" data-icon="volume"></span><span class="btn__label" id="mute-label">음소거</span>` +
      `</button>` +
      `<button type="button" class="btn btn--top btn--iconlabel" id="timer-settings-btn">` +
      `${icon("settings")}<span class="btn__label">설정</span>` +
      `</button>` +
      `<button type="button" class="btn btn--top btn--iconlabel" id="fullscreen-btn">` +
      `<span class="btn__icon" id="fullscreen-icon" data-icon="maximize"></span><span class="btn__label" id="fullscreen-label">전체 화면</span>` +
      `</button>` +
      `</div>` +
      `</header>` +
      voiceNoticeMarkup() +
      `<main class="timer-main" id="main-content" tabindex="-1">` +
      `<div class="timer-topline">` +
      `<div class="timer-status-group">` +
      `<span class="status-badge" id="timer-status-badge" data-tone="focus"><span class="status-badge__icon" id="timer-status-icon"></span><span id="timer-status-text"></span></span>` +
      `<span class="exam-badge" id="exam-badge" hidden>${icon("volumeX")}<span>시험 모드</span></span>` +
      `<p class="timer-status-detail" id="timer-status-detail"></p>` +
      `</div>` +
      `<div class="timer-topline__actions">` +
      `<button type="button" class="btn btn--outline btn--quiet listen-btn" id="listen-btn">${icon("volume")}<span>남은 시간 듣기</span></button>` +
      `<button type="button" class="btn btn--outline btn--quiet lock-btn" id="lock-screen-btn">${icon("lock")}<span>화면 잠금</span></button>` +
      `</div>` +
      `</div>` +
      `<div class="sequence-toolbar" id="sequence-toolbar" hidden>` +
      `<div class="sequence-toolbar__actions">` +
      `<button type="button" class="btn btn--outline btn--small" id="prev-step-btn">${icon("arrowLeft")}<span>이전 단계</span></button>` +
      `<button type="button" class="btn btn--outline btn--small" id="skip-step-btn">${icon("skip")}<span id="skip-step-label">건너뛰기</span></button>` +
      `</div>` +
      `</div>` +
      `<section class="timer-stage" aria-label="타이머 현황">` +
      `<div class="timer-time-wrap">` +
      `<div class="timer-flag-slot">` +
      `<span class="paused-badge" id="paused-badge" hidden>${icon("pause")}<span>일시정지됨</span></span>` +
      `<div class="finish-headline" id="finish-headline" hidden>${icon("flag")}` +
      `<div class="finish-headline__copy">` +
      `<h2 id="finish-headline-title">시간이 끝났어요!</h2>` +
      `<p class="interstitial-countdown" id="interstitial-countdown" hidden></p>` +
      `<p class="auto-return-note" id="auto-return-note" hidden></p>` +
      `</div></div>` +
      `</div>` +
      `<span class="sr-only">남은 시간</span>` +
      `<div class="timer-time" id="timer-time" role="timer" aria-live="off">00:00</div>` +
      `</div>` +
      `<dl class="timer-ledger" aria-label="타이머 정보">` +
      `<div class="ledger-row"><dt>총 시간</dt><dd id="ledger-planned">00:00</dd></div>` +
      `<div class="ledger-row"><dt>종료 예정</dt><dd id="ledger-end">—</dd></div>` +
      `<div class="ledger-row"><dt>남은 비율</dt><dd id="ledger-percent">0%</dd></div>` +
      `</dl>` +
      `</section>` +
      `<div class="finish-summary" id="finish-summary" hidden></div>` +
      `<section class="timer-progress" aria-label="진행률">` +
      `<div class="progress-track" id="timer-progress" role="progressbar" aria-label="남은 시간 비율" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">` +
      `<div class="progress-fill" id="progress-fill"></div>` +
      `</div>` +
      `<div class="progress-meta"><span id="progress-caption">0% 남음</span><span id="progress-total"></span></div>` +
      `<p class="sequence-total" id="sequence-total" hidden></p>` +
      `</section>` +
      `<section class="timer-controls-wrap" aria-label="타이머 조작">` +
      `<div class="timer-controls" id="timer-controls">` +
      `<button type="button" class="btn btn--primary btn--control btn--control-primary" id="primary-time-btn">` +
      `<span class="btn__icon" id="primary-time-icon" data-icon="pause"></span><span id="primary-time-label">일시정지</span>` +
      `</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="sub-minute-btn">−1분</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="add-minute-btn">+1분</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="add-five-btn">+5분</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="reset-timer-btn">${icon("stop")}<span id="reset-timer-label">그만두기</span></button>` +
      `<button type="button" class="btn btn--outline btn--control" id="extend-1-btn">1분 더</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="extend-5-btn">5분 더</button>` +
      `<button type="button" class="btn btn--primary btn--control btn--control-primary" id="restart-btn" hidden>${icon("restart")}<span>다시 하기</span></button>` +
      `<button type="button" class="btn btn--outline btn--control" id="home-from-finished-btn" hidden>${icon("home")}<span>홈으로</span></button>` +
      `</div>` +
      `<p class="shortcut-strip" aria-label="키보드 단축키">` +
      `<span><kbd>Space</kbd> <span id="hint-space">일시정지</span></span>` +
      `<span id="hint-add"><kbd>+</kbd> <kbd>−</kbd> 1분 조절</span>` +
      `<span><kbd>R</kbd> <span id="hint-reset-label">그만두기</span></span>` +
      `<span><kbd>M</kbd> 음소거</span>` +
      `</p>` +
      `</section>` +
      `</main>` +
      `<div class="lock-overlay" id="lock-overlay" hidden>` +
      `<div class="lock-overlay__panel" role="dialog" aria-modal="true" aria-labelledby="lock-title" aria-describedby="lock-desc">` +
      `<span class="lock-overlay__icon" aria-hidden="true">${icon("lock")}</span>` +
      `<div class="lock-overlay__copy">` +
      `<h2 class="lock-overlay__title" id="lock-title">화면 잠금 중</h2>` +
      `<p class="lock-overlay__desc" id="lock-desc">해제하려면 아래 버튼을 1.5초 동안 누르고 있어요.</p>` +
      `</div>` +
      `<button type="button" class="btn btn--primary lock-unlock-btn" id="unlock-screen-btn">` +
      `<span class="lock-unlock-btn__label" id="unlock-label">길게 눌러 잠금 해제</span>` +
      `<span class="lock-unlock-btn__progress" id="unlock-progress" aria-hidden="true"></span>` +
      `</button>` +
      `</div>` +
      `</div>` +
      `</div>`
    );
  }

  private bind(): void {
    const signal = this.abort.signal;

    this.muteButton.addEventListener("click", () => this.app.toggleMute(), {
      signal,
    });
    this.query("#timer-settings-btn").addEventListener(
      "click",
      () => this.app.openSettings(),
      { signal },
    );
    this.fullscreenButton.addEventListener(
      "click",
      () => void this.app.toggleFullscreen(),
      { signal },
    );
    this.lockButton.addEventListener(
      "click",
      () => this.app.setScreenLocked(true),
      { signal },
    );
    this.listenButton.addEventListener(
      "click",
      () => this.app.announceRemaining(),
      { signal },
    );
    this.primaryButton.addEventListener(
      "click",
      () => this.app.togglePrimary(),
      { signal },
    );
    this.subButton.addEventListener("click", () => this.app.subtractMinute(), {
      signal,
    });
    this.addButton.addEventListener("click", () => this.app.addMinute(), {
      signal,
    });
    this.addFiveButton.addEventListener("click", () => this.app.addMinutes(5), {
      signal,
    });
    this.resetButton.addEventListener(
      "click",
      (event) =>
        void requestTimerReset(
          this.app,
          this.confirmDialog,
          event.currentTarget as HTMLElement,
        ),
      { signal },
    );
    this.extend1Button.addEventListener("click", () => this.app.extendFinished(1), {
      signal,
    });
    this.extend5Button.addEventListener("click", () => this.app.extendFinished(5), {
      signal,
    });
    this.restartButton.addEventListener("click", () => this.app.restart(), {
      signal,
    });
    this.homeButton.addEventListener(
      "click",
      () => this.app.goHomeFromFinished(),
      { signal },
    );
    this.prevStepButton.addEventListener(
      "click",
      (event) =>
        void requestSequencePreviousStep(
          this.app,
          this.confirmDialog,
          event.currentTarget as HTMLElement,
        ),
      { signal },
    );
    this.skipStepButton.addEventListener(
      "click",
      () => this.app.skipSequenceStep(),
      { signal },
    );

    // Press-and-hold unlock (pointer + keyboard).
    this.unlockButton.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      this.startHold();
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"] as const) {
      this.unlockButton.addEventListener(type, () => this.cancelHold());
    }
    this.unlockButton.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") {
        return;
      }
      event.preventDefault();
      if (!event.repeat) this.startHold();
    });
    this.unlockButton.addEventListener("keyup", (event) => {
      if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
        event.preventDefault();
        this.cancelHold();
      }
    });
    this.unlockButton.addEventListener("blur", () => this.cancelHold());
  }

  private startHold(): void {
    if (this.holdTimer != null) return;
    this.unlockButton.classList.add("is-holding");
    this.unlockProgressEl.style.transitionDuration = `${UNLOCK_HOLD_MS}ms`;
    this.unlockProgressEl.style.transform = "scaleX(1)";
    this.unlockLabelEl.textContent = "계속 누르고 있어요…";
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.resetHoldVisual();
      this.app.setScreenLocked(false);
    }, UNLOCK_HOLD_MS);
  }

  private cancelHold(): void {
    if (this.holdTimer == null) {
      this.resetHoldVisual();
      return;
    }
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.resetHoldVisual();
  }

  private resetHoldVisual(): void {
    this.unlockButton.classList.remove("is-holding");
    this.unlockProgressEl.style.transitionDuration = "0ms";
    this.unlockProgressEl.style.transform = "scaleX(0)";
    this.unlockLabelEl.textContent = "길게 눌러 잠금 해제";
  }

  private isHiddenOrDetached(element: HTMLElement | null): boolean {
    if (!element) return true;
    if (!element.isConnected) return true;
    if (element.hidden) return true;
    if (element.closest("[hidden]") !== null) return true;
    return false;
  }

  private update(): void {
    const active = this.app.active;
    if (!active) return;

    const now = Date.now();
    const remaining = remainingMs(active, now);
    const timeText = formatRemaining(remaining);
    const status = active.status;
    const examMode = this.app.settings.examMode;
    const interstitial = isSequenceInterstitial(active);
    const finalFinished = status === "finished" && !interstitial;
    const run = active.sequence ?? null;
    const nextOccurrenceStep = run ? getNextSequenceStep(run) : null;

    this.page.dataset.status = status;
    this.page.dataset.kind = active.kind;
    this.page.dataset.exam = String(examMode);
    this.page.dataset.sequence = String(Boolean(run));
    this.page.dataset.locked = String(this.app.screenLocked);

    setText(this.presetLabel, active.label);
    if (run) {
      const step = run.steps[run.stepIndex];
      const repeat = step ? stepRepeat(step) : 1;
      const repeatIndex = run.repeatIndex ?? 0;
      const repeatSuffix =
        repeat > 1 ? ` · 반복 ${repeatIndex + 1}/${repeat}` : "";
      setText(
        this.kickerEl,
        `수업 리듬 · ${run.templateLabel} · ${run.stepIndex + 1}/${run.steps.length} 단계${repeatSuffix}`,
      );
    } else {
      setText(this.kickerEl, "말하는 교실 타이머");
    }

    // Mute is hidden in exam mode (all timer audio is locked off).
    const muted = this.app.muted;
    this.muteButton.hidden = examMode;
    setText(this.muteLabel, muted ? "소리 켜기" : "음소거");
    setIcon(this.muteIcon, muted ? "volumeX" : "volume");
    this.muteButton.classList.toggle("is-active", muted);

    // Fullscreen is hidden entirely when the browser cannot do it or fails.
    this.fullscreenButton.hidden = !this.app.fullscreenSupported;
    setText(
      this.fullscreenLabel,
      this.app.fullscreenActive ? "전체 화면 나가기" : "전체 화면",
    );
    setIcon(
      this.fullscreenIcon,
      this.app.fullscreenActive ? "minimize" : "maximize",
    );

    // Status always pairs an icon with text, never colour alone.
    let badge = statusBadge(status, active.kind);
    if (interstitial) {
      badge = {
        text: "다음 단계",
        icon: "arrowRight",
        detail: "다음 단계를 준비하고 있어요",
        state: "interstitial",
        tone: "finished",
      };
    }
    this.statusBadgeEl.dataset.tone = badge.tone;
    this.statusBadgeEl.dataset.state = badge.state;
    setIcon(this.statusIconEl, badge.icon);
    setText(this.statusTextEl, badge.text);
    this.examBadgeEl.hidden = !examMode;

    let detail = badge.detail;
    if (status === "running" || status === "paused") {
      if (run) {
        const kindLabel = active.kind === "break" ? "휴식 타이머" : "집중 타이머";
        const head = examMode ? "소리 없이 진행" : kindLabel;
        const tail = nextOccurrenceStep ? `다음: ${nextOccurrenceStep.label}` : "마지막 단계";
        detail = `${head} · ${tail}`;
      } else if (examMode) {
        detail = "소리 없이 진행";
      }
    } else if (finalFinished && run) {
      detail = "수업 리듬을 마쳤습니다";
    }
    setText(this.statusDetailEl, detail);

    // Remaining time is the one number updated every second.
    setText(this.timeEl, timeText);
    this.timeEl.classList.toggle("is-long", timeText.length >= 7);
    this.pausedBadgeEl.hidden = status !== "paused";
    this.finishHeadlineEl.hidden = status !== "finished";

    if (status === "finished") {
      if (interstitial) {
        setText(
          this.finishHeadlineTitleEl,
          `다음: ${nextOccurrenceStep?.label ?? "다음 단계"}`,
        );
        this.interstitialCountdownEl.hidden = false;
        const pendingAt = run?.pendingNextAt ?? null;
        if (pendingAt != null) {
          const seconds = Math.max(1, Math.ceil((pendingAt - now) / 1000));
          setText(
            this.interstitialCountdownEl,
            `${seconds}초 뒤 자동으로 시작합니다.`,
          );
        } else if (this.app.settings.sequenceTransitionSeconds === 0) {
          setText(
            this.interstitialCountdownEl,
            "준비되면 ‘바로 시작’을 누르세요.",
          );
        } else {
          setText(this.interstitialCountdownEl, "잠시 후 자동으로 시작합니다.");
        }
      } else {
        setText(
          this.finishHeadlineTitleEl,
          run ? "수업 리듬을 마쳤어요!" : "시간이 끝났어요!",
        );
        this.interstitialCountdownEl.hidden = true;
      }

      const autoReturn = this.app.settings.autoReturnSeconds;
      if (finalFinished && autoReturn > 0) {
        this.autoReturnNoteEl.hidden = false;
        setText(
          this.autoReturnNoteEl,
          `${autoReturn}초 뒤 홈으로 돌아갑니다.`,
        );
      } else {
        this.autoReturnNoteEl.hidden = true;
      }
    } else {
      this.interstitialCountdownEl.hidden = true;
      this.autoReturnNoteEl.hidden = true;
    }

    // Completion summary for a finished rhythm.
    let summaryHtml = "";
    if (finalFinished && run && run.completedSteps && run.completedSteps.length > 0) {
      const summary = summarizeRun(run);
      const rows = run.completedSteps
        .map((record, index) => {
          const step = run.steps[record.stepIndex];
          const repeat = step ? stepRepeat(step) : 1;
          const repeatLabel = repeat > 1 ? ` (${record.repeatIndex + 1}/${repeat})` : "";
          const extras: string[] = [];
          if (record.skipped) extras.push("건너뜀");
          else extras.push(`실제 ${formatSummaryDuration(record.actualMs)}`);
          if (record.extendedMs > 0) {
            extras.push(`+${Math.round(record.extendedMs / 60_000)}분 연장`);
          }
          return (
            `<li class="finish-summary__row">` +
            `<span class="finish-summary__name">${index + 1}. ${escapeHtml(record.label)}${repeatLabel}</span>` +
            `<span class="finish-summary__meta">${escapeHtml(extras.join(" · "))}</span>` +
            `</li>`
          );
        })
        .join("");
      const totalExtras: string[] = [];
      if (summary.extendedMs > 0) {
        totalExtras.push(`연장 ${Math.round(summary.extendedMs / 60_000)}분`);
      }
      if (summary.skippedCount > 0) totalExtras.push(`건너뜀 ${summary.skippedCount}개`);
      summaryHtml =
        `<h3 class="finish-summary__title">단계별 기록</h3>` +
        `<ul class="finish-summary__list">${rows}</ul>` +
        `<p class="finish-summary__total">총 실제 ${escapeHtml(formatSummaryDuration(summary.totalActualMs))} · 계획 ${escapeHtml(formatSummaryDuration(summary.totalPlannedMs))}${totalExtras.length > 0 ? ` · ${escapeHtml(totalExtras.join(" · "))}` : ""}</p>`;
      this.finishSummaryEl.hidden = false;
    } else {
      this.finishSummaryEl.hidden = true;
    }
    if (summaryHtml !== this.lastSummaryHtml) {
      this.lastSummaryHtml = summaryHtml;
      this.finishSummaryEl.innerHTML = summaryHtml;
    }

    // Ledger and progress.
    setText(this.ledgerPlannedEl, formatRemaining(active.plannedMs));
    let endText = "종료";
    if (status === "running" && active.endsAt != null) {
      endText = formatEndClock(active.endsAt, now);
    } else if (status === "paused") {
      endText = "일시정지";
    }
    setText(this.ledgerEndEl, endText);

    const ratio = status === "finished" ? 0 : progressRatio(active, now);
    const percent = Math.round(ratio * 100);
    setText(this.ledgerPercentEl, `${percent}%`);
    setText(this.progressCaptionEl, `${percent}% 남음`);
    setText(this.progressTotalEl, `총 ${formatRemaining(active.plannedMs)}`);
    this.progressEl.setAttribute("aria-valuenow", String(percent));
    this.progressEl.setAttribute("aria-valuetext", `${percent}% 남음`);
    if (ratio !== this.lastRatio) {
      this.lastRatio = ratio;
      // CSSOM style updates are allowed by the strict style-src CSP (unlike
      // inline style attributes), and scaleX avoids a layout pass every second.
      this.progressFillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    // Whole-rhythm remaining time and projected end clock.
    if (run) {
      const totalRemaining = sequenceRemainingMs(active, now);
      let totalText: string;
      if (status === "paused") {
        totalText = `전체 남은 시간 ${formatRemaining(totalRemaining)} · 일시정지 중`;
      } else if (finalFinished) {
        totalText = "전체 남은 시간 00:00 · 수업 리듬 완료";
      } else {
        totalText = `전체 남은 시간 ${formatRemaining(totalRemaining)} · 종료 예정 ${formatEndClock(now + totalRemaining, now)}`;
      }
      this.sequenceTotalEl.hidden = false;
      setText(this.sequenceTotalEl, totalText);
    } else {
      this.sequenceTotalEl.hidden = true;
      setText(this.sequenceTotalEl, "");
    }

    // Sequence toolbar (only while a step is actively running or paused).
    const showToolbar = Boolean(run) && (status === "running" || status === "paused");
    this.sequenceToolbar.hidden = !showToolbar;
    if (showToolbar && run) {
      const repeatIndex = run.repeatIndex ?? 0;
      this.prevStepButton.hidden = run.stepIndex <= 0 && repeatIndex <= 0;
      setText(this.skipStepLabel, nextOccurrenceStep ? "건너뛰기" : "지금 마치기");
    }

    // Controls switch between running/paused, interstitial and final layouts.
    const effectivePhase = interstitial
      ? "interstitial"
      : finalFinished
        ? "finished"
        : status;

    this.primaryButton.hidden = finalFinished;
    this.subButton.hidden = finalFinished || interstitial;
    this.addButton.hidden = finalFinished || interstitial;
    this.addFiveButton.hidden = finalFinished || interstitial;
    this.resetButton.hidden = finalFinished;
    this.extend1Button.hidden = !finalFinished || Boolean(run);
    this.extend5Button.hidden = !finalFinished || Boolean(run);
    this.restartButton.hidden = !finalFinished;
    this.homeButton.hidden = !finalFinished;
    this.controlsEl.classList.toggle("is-finished", finalFinished);
    this.controlsEl.classList.toggle("is-interstitial", interstitial);
    this.controlsEl.classList.toggle(
      "has-finish-extend",
      finalFinished && !run,
    );

    if (!finalFinished) {
      let label = "일시정지";
      let iconName: IconName = "pause";
      if (interstitial) {
        label = "바로 시작";
        iconName = "arrowRight";
      } else if (status === "paused") {
        label = "계속하기";
        iconName = "play";
      }
      setText(this.primaryLabelEl, label);
      setIcon(this.primaryIconEl, iconName);
    }
    setText(
      this.resetLabelEl,
      interstitial ? "시퀀스 그만두기" : "그만두기",
    );

    setText(
      this.hintSpaceEl,
      interstitial
        ? "바로 시작"
        : finalFinished
          ? "다시 하기"
          : status === "paused"
            ? "계속하기"
            : "일시정지",
    );
    this.hintAddEl.hidden = finalFinished || interstitial;
    setText(
      this.hintResetLabelEl,
      finalFinished ? "홈으로" : interstitial ? "시퀀스 그만두기" : "그만두기",
    );

    // Screen lock: overlay + inert background content.
    const locked = this.app.screenLocked;
    this.lockOverlay.hidden = !locked;
    this.topbar.toggleAttribute("inert", locked);
    this.timerMain.toggleAttribute("inert", locked);
    if (locked && !this.lastLocked) {
      this.resetHoldVisual();
      this.unlockButton.focus({ preventScroll: true });
    } else if (!locked && this.lastLocked) {
      this.cancelHold();
      // Move focus to the main control instead of the lock button so a
      // follow-up Space press resumes/pauses rather than locking again.
      const target = this.primaryButton.hidden ? this.restartButton : this.primaryButton;
      if (target.isConnected && !target.hidden) {
        target.focus({ preventScroll: true });
      }
    }
    this.lastLocked = locked;

    // Move focus off controls that just disappeared when a timer/step ends.
    if (effectivePhase !== this.lastPhase) {
      const becameTerminal =
        (effectivePhase === "interstitial" || effectivePhase === "finished") &&
        this.lastPhase !== effectivePhase;
      this.lastPhase = effectivePhase;
      if (becameTerminal) {
        const target = interstitial ? this.primaryButton : this.restartButton;
        const activeElement =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const lostFocus =
          activeElement === null ||
          activeElement === document.body ||
          (this.controlsEl.contains(activeElement) &&
            this.isHiddenOrDetached(activeElement));
        if (lostFocus) target.focus({ preventScroll: true });
      }
    }
  }
}
