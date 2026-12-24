import "./styles/main.css";
import { TalkingTimerApp } from "./app/store";
import {
  CaptionBar,
  ToastHost,
  captionHostMarkup,
  toastHostMarkup,
} from "./ui/banner";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { HomeView } from "./ui/home";
import { SettingsView } from "./ui/settings";
import { installShortcuts } from "./ui/shortcuts";
import { TimerView } from "./ui/timer-view";
import { UpdateHistoryDialog } from "./ui/update-log";

interface ViewHandle {
  destroy(): void;
}

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app root element.");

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
const app = new TalkingTimerApp();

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
  currentView?.destroy();
  currentView = null;
  viewRoot.innerHTML = "";
  captionBar.clear();

  switch (app.route) {
    case "home":
      currentView = new HomeView(app, viewRoot, () => updateHistory.open());
      break;
    case "timer":
      currentView = new TimerView(app, viewRoot, confirmDialog);
      break;
    case "settings":
      currentView = new SettingsView(app, viewRoot, confirmDialog);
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
app.afterMount();
installShortcuts(app, confirmDialog);

// The skip link targets <main id="main-content">. Because the app uses hash
// routes, intercept the click so "#main-content" never becomes a route.
mustQuery<HTMLAnchorElement>("#skip-link").addEventListener("click", (event) => {
  const main = document.getElementById("main-content");
  if (!main) return;
  event.preventDefault();
  main.focus({ preventScroll: true });
  main.scrollIntoView({ block: "start" });
});

function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const register = (): void => {
    const swUrl = new URL("sw.js", document.baseURI).href;
    const scope = new URL("./", document.baseURI).pathname;
    navigator.serviceWorker.register(swUrl, { scope }).catch(() => {
      // Offline support is an enhancement; the timer still works without it.
    });
  };
  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register, { once: true });
  }
}

registerServiceWorker();
