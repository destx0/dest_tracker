import { useEffect, useState } from 'react';
import browser from "webextension-polyfill";
import { favLetter, getHostname, isHostnameInList } from "../lib/sites";
import "./Popup.css";

function formatTime(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(s)}s`;
}

export default function() {
  const [host, setHost] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [tag, setTag] = useState<"" | "productive" | "distracting">("");

  useEffect(() => {
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);

  async function load() {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    const hostname = getHostname(tab.url);
    setHost(hostname);
    const r = await browser.storage.local.get("timeTracking");
    setSeconds(r.timeTracking?.[hostname]?.timeSpent || 0);
    const [ls, ps] = await Promise.all([
      browser.runtime.sendMessage({ type: "getLimitedSites" }),
      browser.runtime.sendMessage({ type: "getProductiveSites" }),
    ]);
    const limited = ls.limitedSites || [];
    const productive = ps.productiveSites || [];
    if (isHostnameInList(hostname, productive)) setTag("productive");
    else if (isHostnameInList(hostname, limited)) setTag("distracting");
    else setTag("");
  }

  async function openOptions() {
    await browser.runtime.openOptionsPage();
  }

  return (
    <div className="container">
      <header className="header">
        <div className="brand"><div className="mark" /><span className="title">Tab Time</span></div>
        <button className="settings" type="button" onClick={openOptions} aria-label="Open settings">Settings</button>
      </header>
      <section className="hero">
        <div className="site">
          <span className="site-icon">{favLetter(host)}</span>
          <span className="site-host">{host || "No site"}</span>
        </div>
        <span className="hero-value">{formatTime(seconds)}</span>
        <span className={`hero-meta ${tag}`}>{tag === "productive" ? "Productive" : tag === "distracting" ? "Distracting" : "Today"}</span>
      </section>
    </div>
  );
}
