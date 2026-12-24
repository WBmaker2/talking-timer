import "./styles/main.css";
import { TalkingTimerApp } from "./app/store";
import { formatImportSummary } from "./domain/library";
import {
  initServiceWorkerUpdates,
  type ServiceWorkerUpdateApi,
} from "./platform/service-worker";
import {
  CaptionBar,
  ToastHost,
  captionHostMarkup,
  toastHostMarkup,
} from "./ui/banner";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { HomeView } from "./ui/home";
import { SequenceEditorDialog } from "./ui/sequence-editor";
import { SettingsView } from "./ui/settings";
import { ShortcutHelpDialog } from "./ui/shortcut-help";
import { installShortcuts } from "./ui/shortcuts";
import { TimerView } from "./ui/timer-view";
import { UpdateHistoryDialog } from "./ui/update-log";
import { UpdateNotice } from "./ui/update-notice";

interface ViewHandle {
  destroy(): void;
  publicShowSequences?(): void;
  publicFocusPreset?(presetId: string): boolean;
}

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app root element.");

// PWA shortcut parameters are read before the app canonicalizes the hash.
const bootParams = new URLSearchParams(window.location.search);
const bootPreset = bootParams.get("preset");
const bootView = bootParams.get("view");
const bootShare = bootParams.get("share");

root.innerHTML =
  `<div id="view-root" class="view-root"></div>` +
  captionHostMarkup() +
  toastHostMarkup();

function mustQuery<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

const viewRoot = mustQuery<HTMLElement>("#view-root");
const toast = new ToastHost(
  mustQuery<HTMLElement>("#toast-region"),
  mustQuery<HTMLElement>("[data-toast]"),
);
const captionBar = new CaptionBar(
  mustQuery<HTMLElement>("#caption-host"),
  mustQuery<HTMLElement>("#caption-text"),
);
const confirmDialog = new ConfirmDialog();
const updateHistory = new UpdateHistoryDialog();
const shortcutHelp = new ShortcutHelpDialog();
const sequenceEditor = new SequenceEditorDialog();
const app = new TalkingTimerApp();

// Drop PWA shortcut query parameters from the visible URL.
if (window.location.search) {
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.hash}`,
  );
}

const openUpdateLog = (opener?: HTMLElement): void => updateHistory.open(opener);
const openShortcutHelp = (opener?: HTMLElement): void => shortcutHelp.open(opener);

let currentView: ViewHandle | null = null;

function syncVoiceUi(): void {
  const unavailable = app.voiceStatus === "unavailable";
  document
    .querySelectorAll<HTMLElement>("[data-voice-notice], [data-voice-warning]")
    .forEach((notice) => {
      notice.hidden = !unavailable;
    });
}

function renderRoute(): void {
  app.stopPreviews();
  currentView?.destroy();
  currentView = null;
  viewRoot.innerHTML = "";
  captionBar.clear();

  switch (app.route) {
    case "home":
      currentView = new HomeView(app, viewRoot, {
        openUpdateLog,
        openShortcutHelp,
        sequenceEditor,
        confirmDialog,
      });
      break;
    case "timer":
      currentView = new TimerView(app, viewRoot, confirmDialog);
      break;
    case "settings":
      currentView = new SettingsView(app, viewRoot, confirmDialog, {
        openUpdateLog,
        openShortcutHelp,
      });
      break;
  }
  syncVoiceUi();
}

app.on("route", renderRoute);
app.on("announcement", ({ text }) => captionBar.show(text));
app.on("toast", (message) => toast.show(message));
app.on("voice", syncVoiceUi);

// Initial screen. afterMount() runs pending recovery/finish checks after the
// view is subscribed, so a restored or just-finished timer is captioned.
renderRoute();
// Assignments happen inside renderRoute(), which TypeScript's control-flow
// analysis cannot see through; read it back through a helper.
const initialView = currentView as ViewHandle | null;
if (initialView && typeof initialView.publicShowSequences === "function") {
  if (bootView === "sequences") {
    initialView.publicShowSequences();
  } else if (bootPreset) {
    initialView.publicFocusPreset?.(bootPreset);
  }
}
app.afterMount();
installShortcuts(app, { confirmDialog, openShortcutHelp });

// Serverless share link (?share=...): validate, confirm, then import and
// re-render so new presets/rhythms appear immediately.
async function handleBootShare(code: string): Promise<void> {
  const result = app.previewShareImport(code);
  if (!result.ok) {
    toast.show(result.message);
    return;
  }
  const confirmed = await confirmDialog.open(
    {
      title: "공유 링크를 가져올까요?",
      message: formatImportSummary(result),
      confirmLabel: "가져오기",
      cancelLabel: "취소",
      tone: "primary",
    },
    document.getElementById("main-content"),
  );
  if (!confirmed) return;
  app.applyLibraryImport(result);
  renderRoute();
}
if (bootShare) {
  void handleBootShare(bootShare);
}

// The skip link targets <main id="main-content">. Because the app uses hash
// routes, intercept the click so "#main-content" never becomes a route.
mustQuery<HTMLAnchorElement>("#skip-link").addEventListener("click", (event) => {
  const main = document.getElementById("main-content");
  if (!main) return;
  event.preventDefault();
  main.focus({ preventScroll: true });
  main.scrollIntoView({ block: "start" });
});

// Service worker update flow (production only; returns null in dev/tests).
const updateNotice = new UpdateNotice({
  onApply: (worker) => {
    if (swApi) swApi.applyUpdate(worker);
    else window.location.reload();
  },
});
let swApi: ServiceWorkerUpdateApi | null = null;
swApi = initServiceWorkerUpdates({
  onUpdateAvailable: (worker) => updateNotice.show(worker),
  onReload: () => window.location.reload(),
  onApplyFailed: () => updateNotice.markFailed(),
});
