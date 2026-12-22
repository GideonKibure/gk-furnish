const KEY = "gk-save-data";

/** Stored choice wins. With no choice, follow the browser's data-saver flag. */
export function saveDataChoice(stored: string | null, connectionSave: boolean | undefined) {
  if (stored === "1") return true;
  if (stored === "0") return false;
  return connectionSave === true;
}

export function readSaveData() {
  if (typeof localStorage === "undefined") return false;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(KEY);
  } catch {
    return false;
  }
  const connection = navigator as Navigator & { connection?: { saveData?: boolean } };
  return saveDataChoice(stored, connection.connection?.saveData);
}

export function writeSaveData(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* This visit still keeps the choice in memory. */
  }
}

/** Videos that may start on their own in one product grid. The rest wait for a tap. */
export const AUTOPLAY_VIDEO_LIMIT = 2;

/**
 * Start videos by themselves only on a fast link. Browsers without the connection API
 * (Safari, Firefox) count as fast only on a wide screen, which is rarely a phone on mobile data.
 */
export function fastConnection(effectiveType: string | undefined, wideScreen: boolean) {
  if (effectiveType) return effectiveType === "4g";
  return wideScreen;
}

export function readFastConnection() {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const connection = navigator as Navigator & { connection?: { effectiveType?: string } };
  return fastConnection(connection.connection?.effectiveType, window.matchMedia("(min-width: 768px)").matches);
}
