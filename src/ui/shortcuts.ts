import type { ConfirmDialog } from "./confirm-dialog";
import type { TalkingTimerApp } from "../app/store";
import {
  requestSequencePreviousStep,
  requestTimerReset,
} from "./timer-view";

const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const ACTIVATION_SELECTOR =
  'button, a[href], summary, [role="button"], [role="link"], input, select, textarea';

export interface ShortcutActions {
  confirmDialog: ConfirmDialog;
  openShortcutHelp: () => void;
}

function matchesSelector(target: EventTarget | null, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

function hasOpenDialog(): boolean {
  return document.querySelector("dialog[open]") !== null;
}

/** Moves keyboard focus through the visible preset tiles; N starts at the first. */
export function focusNextPreset(step = 1): void {
  const tiles = [
    ...document.querySelectorAll<HTMLButtonElement>("[data-preset-tile]"),
  ].filter((tile) => tile.offsetParent !== null);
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
 * - Space: quick start / pause / resume / restart / start next sequence step
 * - T: announce remaining time once (timer)
 * - R: reset (with confirmation while running or waiting between steps)
 * - +: add one minute, -: subtract one minute
 * - ]: skip the current rhythm step, [: go back to the previous step
 * - N: focus the next preset tile on Home (timer panel)
 * - F: toggle fullscreen
 * - M: toggle mute (exam mode shows an explanation toast)
 * - ?: open the shortcut help dialog
 * Shortcuts never fire while typing, while a dialog is open, or with modifiers.
 */
export function installShortcuts(
  app: TalkingTimerApp,
  actions: ShortcutActions,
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
    if (app.screenLocked) return;
    if (matchesSelector(event.target, EDITABLE_SELECTOR)) return;

    const code = event.code;
    const key = event.key;
    const route = app.route;

    // Keyboard help: works on every route.
    if (key === "?" || (code === "Slash" && event.shiftKey)) {
      event.preventDefault();
      if (!event.repeat) actions.openShortcutHelp();
      return;
    }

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

    if (code === "KeyT") {
      event.preventDefault();
      if (!event.repeat) app.announceRemaining();
      return;
    }

    if (code === "KeyR") {
      event.preventDefault();
      if (!event.repeat) void requestTimerReset(app, actions.confirmDialog);
      return;
    }

    if (key === "+" || key === "=" || code === "NumpadAdd" || code === "Equal") {
      event.preventDefault();
      if (!event.repeat) app.addMinute();
      return;
    }

    if (key === "-" || key === "_" || code === "NumpadSubtract" || code === "Minus") {
      event.preventDefault();
      if (!event.repeat) app.subtractMinute();
      return;
    }

    if (code === "BracketRight") {
      event.preventDefault();
      if (!event.repeat && app.active?.sequence) app.skipSequenceStep();
      return;
    }

    if (code === "BracketLeft") {
      event.preventDefault();
      if (!event.repeat && app.active?.sequence) {
        void requestSequencePreviousStep(app, actions.confirmDialog);
      }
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
