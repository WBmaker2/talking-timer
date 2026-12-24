import type { ConfirmDialog } from "./confirm-dialog";
import type { TalkingTimerApp } from "../app/store";
import {
  formatEndClock,
  formatRemaining,
  progressRatio,
  remainingMs,
} from "../domain/timer";
import type { TimerKind } from "../domain/types";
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

function statusBadge(
  status: "running" | "paused" | "finished",
  kind: TimerKind,
): { text: string; icon: IconName; detail: string; state: string; tone: string } {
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
): Promise<void> {
  const active = app.active;
  if (!active) return;
  if (active.status === "finished") {
    app.goHomeFromFinished();
    return;
  }

  const confirmed = await confirmDialog.open({
    title: "타이머를 그만둘까요?",
    message: "지금까지 진행한 시간은 사라져요. 홈으로 돌아갑니다.",
    confirmLabel: "그만두기",
    cancelLabel: "계속하기",
    tone: "danger",
  });
  if (confirmed) app.resetToHome();
}

export class TimerView {
  private readonly abort = new AbortController();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly page: HTMLElement;
  private readonly presetLabel: HTMLElement;
  private readonly muteButton: HTMLButtonElement;
  private readonly muteIcon: HTMLElement;
  private readonly muteLabel: HTMLElement;
  private readonly fullscreenButton: HTMLButtonElement;
  private readonly fullscreenIcon: HTMLElement;
  private readonly fullscreenLabel: HTMLElement;
  private readonly statusBadgeEl: HTMLElement;
  private readonly statusIconEl: HTMLElement;
  private readonly statusTextEl: HTMLElement;
  private readonly statusDetailEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly pausedBadgeEl: HTMLElement;
  private readonly finishHeadlineEl: HTMLElement;
  private readonly ledgerPlannedEl: HTMLElement;
  private readonly ledgerEndEl: HTMLElement;
  private readonly ledgerPercentEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly progressFillEl: HTMLElement;
  private readonly progressCaptionEl: HTMLElement;
  private readonly progressTotalEl: HTMLElement;
  private readonly controlsEl: HTMLElement;
  private readonly primaryButton: HTMLButtonElement;
  private readonly primaryIconEl: HTMLElement;
  private readonly primaryLabelEl: HTMLElement;
  private readonly addButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly restartButton: HTMLButtonElement;
  private readonly homeButton: HTMLButtonElement;
  private readonly hintSpaceEl: HTMLElement;
  private readonly hintAddEl: HTMLElement;
  private readonly hintResetLabelEl: HTMLElement;

  private lastRatio = -1;

  constructor(
    private readonly app: TalkingTimerApp,
    private readonly container: HTMLElement,
    private readonly confirmDialog: ConfirmDialog,
  ) {
    this.container.innerHTML = this.template();
    this.page = this.query(".page--timer");
    this.presetLabel = this.query("#timer-preset-label");
    this.muteButton = this.query<HTMLButtonElement>("#mute-btn");
    this.muteIcon = this.query("#mute-icon");
    this.muteLabel = this.query("#mute-label");
    this.fullscreenButton = this.query<HTMLButtonElement>("#fullscreen-btn");
    this.fullscreenIcon = this.query("#fullscreen-icon");
    this.fullscreenLabel = this.query("#fullscreen-label");
    this.statusBadgeEl = this.query("#timer-status-badge");
    this.statusIconEl = this.query("#timer-status-icon");
    this.statusTextEl = this.query("#timer-status-text");
    this.statusDetailEl = this.query("#timer-status-detail");
    this.timeEl = this.query("#timer-time");
    this.pausedBadgeEl = this.query("#paused-badge");
    this.finishHeadlineEl = this.query("#finish-headline");
    this.ledgerPlannedEl = this.query("#ledger-planned");
    this.ledgerEndEl = this.query("#ledger-end");
    this.ledgerPercentEl = this.query("#ledger-percent");
    this.progressEl = this.query("#timer-progress");
    this.progressFillEl = this.query("#progress-fill");
    this.progressCaptionEl = this.query("#progress-caption");
    this.progressTotalEl = this.query("#progress-total");
    this.controlsEl = this.query("#timer-controls");
    this.primaryButton = this.query<HTMLButtonElement>("#primary-time-btn");
    this.primaryIconEl = this.query("#primary-time-icon");
    this.primaryLabelEl = this.query("#primary-time-label");
    this.addButton = this.query<HTMLButtonElement>("#add-minute-btn");
    this.resetButton = this.query<HTMLButtonElement>("#reset-timer-btn");
    this.restartButton = this.query<HTMLButtonElement>("#restart-btn");
    this.homeButton = this.query<HTMLButtonElement>("#home-from-finished-btn");
    this.hintSpaceEl = this.query("#hint-space");
    this.hintAddEl = this.query("#hint-add");
    this.hintResetLabelEl = this.query("#hint-reset-label");

    this.bind();
    this.update();
    this.unsubscribers.push(this.app.on("state", () => this.update()));
  }

  destroy(): void {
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
      `<div class="page page--timer" data-status="running" data-kind="focus">` +
      `<header class="topbar topbar--timer">` +
      `<div class="timer-heading-group">` +
      brandMarkup("brand-mark--small") +
      `<div class="timer-title-wrap">` +
      `<span class="brand-kicker">말하는 교실 타이머</span>` +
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
      `<span class="status-badge" id="timer-status-badge" data-tone="focus"><span class="status-badge__icon" id="timer-status-icon"></span><span id="timer-status-text"></span></span>` +
      `<p class="timer-status-detail" id="timer-status-detail"></p>` +
      `</div>` +
      `<section class="timer-stage" aria-label="타이머 현황">` +
      `<div class="timer-time-wrap">` +
      `<div class="timer-flag-slot">` +
      `<span class="paused-badge" id="paused-badge" hidden>${icon("pause")}<span>일시정지됨</span></span>` +
      `<div class="finish-headline" id="finish-headline" hidden>${icon("flag")}<h2>시간이 끝났어요!</h2></div>` +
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
      `<section class="timer-progress" aria-label="진행률">` +
      `<div class="progress-track" id="timer-progress" role="progressbar" aria-label="남은 시간 비율" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">` +
      `<div class="progress-fill" id="progress-fill"></div>` +
      `</div>` +
      `<div class="progress-meta"><span id="progress-caption">0% 남음</span><span id="progress-total"></span></div>` +
      `</section>` +
      `<section class="timer-controls-wrap" aria-label="타이머 조작">` +
      `<div class="timer-controls" id="timer-controls">` +
      `<button type="button" class="btn btn--primary btn--control btn--control-primary" id="primary-time-btn">` +
      `<span class="btn__icon" id="primary-time-icon" data-icon="pause"></span><span id="primary-time-label">일시정지</span>` +
      `</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="add-minute-btn">+1분</button>` +
      `<button type="button" class="btn btn--outline btn--control" id="reset-timer-btn">${icon("stop")}<span>그만두기</span></button>` +
      `<button type="button" class="btn btn--primary btn--control btn--control-primary" id="restart-btn" hidden>${icon("restart")}<span>다시 하기</span></button>` +
      `<button type="button" class="btn btn--outline btn--control" id="home-from-finished-btn" hidden>${icon("home")}<span>홈으로</span></button>` +
      `</div>` +
      `<p class="shortcut-strip" aria-label="키보드 단축키">` +
      `<span><kbd>Space</kbd> <span id="hint-space">일시정지</span></span>` +
      `<span id="hint-add"><kbd>+</kbd> 1분 연장</span>` +
      `<span><kbd>R</kbd> <span id="hint-reset-label">그만두기</span></span>` +
      `<span><kbd>M</kbd> 음소거</span>` +
      `</p>` +
      `</section>` +
      `</main>` +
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
    this.primaryButton.addEventListener(
      "click",
      () => this.app.togglePrimary(),
      { signal },
    );
    this.addButton.addEventListener("click", () => this.app.addMinute(), {
      signal,
    });
    this.resetButton.addEventListener(
      "click",
      () => void requestTimerReset(this.app, this.confirmDialog),
      { signal },
    );
    this.restartButton.addEventListener("click", () => this.app.restart(), {
      signal,
    });
    this.homeButton.addEventListener(
      "click",
      () => this.app.goHomeFromFinished(),
      { signal },
    );
  }

  private update(): void {
    const active = this.app.active;
    if (!active) return;

    const now = Date.now();
    const remaining = remainingMs(active, now);
    const timeText = formatRemaining(remaining);
    const status = active.status;

    this.page.dataset.status = status;
    this.page.dataset.kind = active.kind;

    setText(this.presetLabel, active.label);

    // Mute control: label describes the next action, icon mirrors it.
    const muted = this.app.muted;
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
    const badge = statusBadge(status, active.kind);
    this.statusBadgeEl.dataset.tone = badge.tone;
    this.statusBadgeEl.dataset.state = badge.state;
    setIcon(this.statusIconEl, badge.icon);
    setText(this.statusTextEl, badge.text);
    setText(this.statusDetailEl, badge.detail);

    // Remaining time is the one number updated every second.
    setText(this.timeEl, timeText);
    this.timeEl.classList.toggle("is-long", timeText.length >= 7);
    this.pausedBadgeEl.hidden = status !== "paused";
    this.finishHeadlineEl.hidden = status !== "finished";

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

    // Controls switch between running/paused and finished layouts.
    const finished = status === "finished";
    this.primaryButton.hidden = finished;
    this.addButton.hidden = finished;
    this.resetButton.hidden = finished;
    this.restartButton.hidden = !finished;
    this.homeButton.hidden = !finished;
    this.controlsEl.classList.toggle("is-finished", finished);

    if (!finished) {
      const paused = status === "paused";
      setText(this.primaryLabelEl, paused ? "계속하기" : "일시정지");
      setIcon(this.primaryIconEl, paused ? "play" : "pause");
    }

    setText(
      this.hintSpaceEl,
      finished ? "다시 하기" : status === "paused" ? "계속하기" : "일시정지",
    );
    this.hintAddEl.hidden = finished;
    setText(this.hintResetLabelEl, finished ? "홈으로" : "그만두기");
  }
}
