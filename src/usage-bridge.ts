import browser from "webextension-polyfill";

// Tells the local usage-tracker which site is showing and whether a video is playing there.
// Only the hostname is sent, and nothing from private windows. Native messaging stays on this computer.

const NATIVE_HOST = "usage_tracker";
const RETRY_MS = 60_000;

let native: browser.Runtime.Port | null = null;
let focusedWindowId: number = browser.windows.WINDOW_ID_NONE;
let lastSent = "";
let reportNumber = 0;
// Open ports from frames with a playing video, by tab. A frame that goes away closes its port.
const videoPorts = new Map<number, Set<browser.Runtime.Port>>();

export function isVideoPlaying(tabId: number): boolean {
  return videoPorts.has(tabId);
}

function connect() {
  try {
    native = browser.runtime.connectNative(NATIVE_HOST);
  } catch {
    return; // Chrome build: no native messaging permission
  }
  native.onDisconnect.addListener(() => {
    native = null;
    setTimeout(connect, RETRY_MS);
  });
  lastSent = "";
  void report();
}

async function visibleTab() {
  const hidden = { visible: false, site: null as string | null, video: false };
  if (focusedWindowId === browser.windows.WINDOW_ID_NONE) return hidden;
  const [tab] = await browser.tabs.query({ active: true, windowId: focusedWindowId });
  if (!tab || tab.incognito) return hidden;
  const isWeb = /^https?:/.test(tab.url || "");
  return {
    visible: true,
    site: isWeb ? new URL(tab.url!).hostname : null,
    video: tab.id !== undefined && videoPorts.has(tab.id)
  };
}

async function report() {
  const number = ++reportNumber;
  const state = await visibleTab().catch(() => null);
  if (!state || number !== reportNumber || !native) return; // a newer report is on its way
  const text = JSON.stringify(state);
  if (text === lastSent) return;
  lastSent = text;
  native.postMessage(state);
}

export async function startUsageBridge() {
  browser.runtime.onConnect.addListener((port) => {
    const tabId = port.sender?.tab?.id;
    if (port.name !== "video-playing" || tabId === undefined) return;
    const ports = videoPorts.get(tabId) || new Set();
    videoPorts.set(tabId, ports.add(port));
    port.onDisconnect.addListener(() => {
      ports.delete(port);
      if (ports.size === 0) videoPorts.delete(tabId);
      void report();
    });
    void report();
  });

  browser.tabs.onActivated.addListener(() => void report());
  browser.tabs.onUpdated.addListener((_tabId, change, tab) => {
    if (change.url && tab.active) void report();
  });
  browser.windows.onFocusChanged.addListener((windowId) => {
    focusedWindowId = windowId;
    void report();
  });

  const current = await browser.windows.getLastFocused().catch(() => null);
  if (current?.focused && current.id !== undefined) focusedWindowId = current.id;
  connect();
}
