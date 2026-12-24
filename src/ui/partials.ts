import { icon } from "./icons";

export const VOICE_UNAVAILABLE_TEXT =
  "이 기기에는 한국어 음성이 없어 차임과 화면으로 알려드려요.";

/** Shared notice rendered at the top of every route; main.ts toggles hidden. */
export function voiceNoticeMarkup(): string {
  return (
    `<div class="voice-notice" data-voice-notice role="status" hidden>` +
    `${icon("info")}<p>${VOICE_UNAVAILABLE_TEXT}</p></div>`
  );
}

export function brandMarkup(extraClass = ""): string {
  const className = extraClass ? `brand-mark ${extraClass}` : "brand-mark";
  return `<span class="${className}" aria-hidden="true">${icon("clock")}</span>`;
}
