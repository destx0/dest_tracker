// Runs in every frame. Holds a port to the background open while a video is playing in view.
// Uses the bare extension API: this loads in every iframe, so it stays tiny.

declare const chrome: {
  runtime: { connect(info: { name: string }): { disconnect(): void; onDisconnect: { addListener(fn: () => void): void } } };
};

const CHECK_MS = 5000;
let port: ReturnType<typeof chrome.runtime.connect> | null = null;

function isWatchable(video: HTMLVideoElement): boolean {
  if (video.paused || video.ended || video.readyState < 3) return false;
  // Muted loops are decoration, and tiny players are music.
  if (video.loop && (video.muted || video.volume === 0)) return false;
  const box = video.getBoundingClientRect();
  return box.width >= 200 && box.height >= 110 &&
    box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
}

function check() {
  const playing = document.visibilityState === "visible" &&
    Array.from(document.querySelectorAll("video")).some(isWatchable);
  if (playing && !port) {
    try {
      port = chrome.runtime.connect({ name: "video-playing" });
      port.onDisconnect.addListener(() => { port = null; });
    } catch {
      clearInterval(timer); // the extension was reloaded; its new copy of this script takes over
    }
  } else if (!playing && port) {
    port.disconnect();
    port = null;
  }
}

const timer = setInterval(() => {
  if (port || document.visibilityState === "visible") check();
}, CHECK_MS);
for (const event of ["playing", "pause", "ended", "emptied"]) document.addEventListener(event, check, true);
document.addEventListener("visibilitychange", check);
check();

export {};
