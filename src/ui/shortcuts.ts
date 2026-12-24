import type { ConfirmDialog } from "./confirm-dialog";
import type { TalkingTimerApp } from "../app/store";
import { requestTimerReset } from "./timer-view";

const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const ACTIVATION_SELECTOR =
  'button, a[href], summary, [role="button"], [role="link"], input, select, textarea';

function matchesSelector(target: EventTarget | null, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

function hasOpenDialog(): boolean {
  return document.querySelector("dialog[open]") !== null;
}

/** Moves keyboard focus through the five preset tiles; N starts at the first. */
export function focusNextPreset(step = 1): void {
  const tiles = [
    ...document.querySelectorAll<HTMLButtonElement>("[data-preset-tile]"),
  ];
  if (tiles.length === 0) return;

  const current = document.activeElement;
  const index = tiles.findIndex((tile) => tile === current);
  const next =
    index === -1
      ? step >= 0
        ? 0
        : tiles.length - 1
      : (index + step + tiles.length) % tiles.length;
  tiles[next]?.focus();
}

/**
 * Global keyboard shortcuts.
 * - Space: start the highlighted/home preset or pause/resume/restart the timer
 * - R: reset (with confirmation while running)
 * - +: add one minute
 * - N: focus the next preset tile on Home
 * - F: toggle fullscreen
 * - M: toggle mute
 * Shortcuts never fire while typing, while a dialog is open, or when a
 * modifier (Ctrl/Cmd/Alt) is held. Space on a focused button keeps the
 * button's native activation instead of being hijacked.
 */
export function installShortcuts(
  app: TalkingTimerApp,
  confirmDialog: ConfirmDialog,
): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing
    ) {
      return;
    }
    if (hasOpenDialog()) return;
    if (matchesSelector(event.target, EDITABLE_SELECTOR)) return;

    const code = event.code;
    const key = event.key;
    const route = app.route;

    if (code === "Space" || key === " ") {
      if (matchesSelector(event.target, ACTIVATION_SELECTOR)) {
        // A focused button/link receives Space natively (press = activate).
        return;
      }
      if (route === "timer") {
        event.preventDefault();
        if (!event.repeat) app.togglePrimary();
      } else if (route === "home") {
        event.preventDefault();
        if (!event.repeat) app.startQuick();
      }
      return;
    }

    if (route === "home" && code === "KeyN") {
      event.preventDefault();
      if (!event.repeat) focusNextPreset(event.shiftKey ? -1 : 1);
      return;
    }

    if (route === "home" && code === "KeyM") {
      event.preventDefault();
      if (!event.repeat) app.toggleMute();
      return;
    }

    if (route === "home" && code === "KeyF") {
      event.preventDefault();
      if (!event.repeat) void app.toggleFullscreen();
      return;
    }

    if (route !== "timer") return;

    if (code === "KeyR") {
      event.preventDefault();
      if (!event.repeat) void requestTimerReset(app, confirmDialog);
      return;
    }

    if (key === "+" || key === "=" || code === "NumpadAdd" || code === "Equal") {
      event.preventDefault();
      if (!event.repeat) app.addMinute();
      return;
    }

    if (code === "KeyF") {
      event.preventDefault();
      if (!event.repeat) void app.toggleFullscreen();
      return;
    }

    if (code === "KeyM") {
      event.preventDefault();
      if (!event.repeat) app.toggleMute();
    }
  };

  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}
