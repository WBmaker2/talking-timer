type WebkitDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type WebkitElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export function isFullscreenSupported(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as WebkitDocument;
  const root = document.documentElement as WebkitElement;
  return Boolean(
    (doc.fullscreenEnabled && typeof root.requestFullscreen === "function") ||
      (doc.webkitFullscreenEnabled &&
        typeof root.webkitRequestFullscreen === "function"),
  );
}

export function isFullscreenActive(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as WebkitDocument;
  return Boolean(document.fullscreenElement ?? doc.webkitFullscreenElement);
}

export async function enterFullscreen(
  element: HTMLElement = document.documentElement,
): Promise<void> {
  const target = element as WebkitElement;
  if (typeof target.requestFullscreen === "function") {
    await target.requestFullscreen();
    return;
  }
  if (typeof target.webkitRequestFullscreen === "function") {
    await target.webkitRequestFullscreen();
    return;
  }
  throw new Error("Fullscreen API is not available.");
}

export async function exitFullscreen(): Promise<void> {
  const doc = document as WebkitDocument;
  if (typeof document.exitFullscreen === "function") {
    await document.exitFullscreen();
    return;
  }
  if (typeof doc.webkitExitFullscreen === "function") {
    await doc.webkitExitFullscreen();
    return;
  }
  throw new Error("Fullscreen API is not available.");
}

/** Toggles fullscreen on the document root and returns the resulting state. */
export async function toggleFullscreen(): Promise<boolean> {
  if (isFullscreenActive()) {
    await exitFullscreen();
  } else {
    await enterFullscreen(document.documentElement);
  }
  return isFullscreenActive();
}

export function onFullscreenChange(listener: () => void): () => void {
  document.addEventListener("fullscreenchange", listener);
  document.addEventListener("webkitfullscreenchange", listener);
  return () => {
    document.removeEventListener("fullscreenchange", listener);
    document.removeEventListener("webkitfullscreenchange", listener);
  };
}
