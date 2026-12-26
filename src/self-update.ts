import browser from "webextension-polyfill";

// Zen loads this extension straight from dist/. Each build ends by writing dist/build-id, so a changed id
// means a finished build: reload to run it. In a packaged copy the id never changes.

const CHECK_MS = 5_000;

export function startSelfUpdate() {
  let loaded: string | null = null;
  setInterval(async () => {
    const id = await fetch(browser.runtime.getURL("build-id"), { cache: "no-store" })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    if (!id) return;
    if (loaded === null) loaded = id;
    else if (id !== loaded) browser.runtime.reload();
  }, CHECK_MS);
}
