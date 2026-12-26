import { useEffect, useMemo, useState } from "react";
import browser from "webextension-polyfill";
import {
  DEFAULT_DAILY_BONUS_SECONDS,
  DEFAULT_INACTIVITY_TIMEOUT_SECONDS,
  DEFAULT_PRODUCTIVITY_RATIO
} from "../lib/constants";
import { favLetter, normalizeSitePattern, normalizeWebUrl } from "../lib/sites";
import { DailyBalance, RedirectSite, TabTimeData, clampInactivityTimeoutSeconds, clampRatio } from "../lib/storage";
import "./Options.css";

type TabName = "limited" | "productive" | "redirects";

interface OptionsState {
  limitedSites: string[];
  productiveSites: string[];
  redirectSites: RedirectSite[];
  dailyBonusSeconds: number;
  productivityRatio: number;
  inactivityTimeoutSeconds: number;
  balance: DailyBalance | null;
  timeData: TabTimeData[];
}

const emptyState: OptionsState = {
  limitedSites: [],
  productiveSites: [],
  redirectSites: [],
  dailyBonusSeconds: DEFAULT_DAILY_BONUS_SECONDS,
  productivityRatio: DEFAULT_PRODUCTIVITY_RATIO,
  inactivityTimeoutSeconds: DEFAULT_INACTIVITY_TIMEOUT_SECONDS,
  balance: null,
  timeData: []
};

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${total}s`;
}

export default function Options() {
  const [state, setState] = useState<OptionsState>(emptyState);
  const [activeTab, setActiveTab] = useState<TabName>("limited");
  const [siteInput, setSiteInput] = useState("");
  const [redirectName, setRedirectName] = useState("");
  const [redirectUrl, setRedirectUrl] = useState("");
  const [allowanceMinutes, setAllowanceMinutes] = useState(Math.round(DEFAULT_DAILY_BONUS_SECONDS / 60));
  const [ratioInput, setRatioInput] = useState(String(DEFAULT_PRODUCTIVITY_RATIO));
  const [inactivityInput, setInactivityInput] = useState(String(DEFAULT_INACTIVITY_TIMEOUT_SECONDS));
  const [status, setStatus] = useState("");
  const [resetArmed, setResetArmed] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    const [limited, productive, redirects, allowance, ratio, inactivity, balance, tracking] = await Promise.all([
      browser.runtime.sendMessage({ type: "getLimitedSites" }),
      browser.runtime.sendMessage({ type: "getProductiveSites" }),
      browser.runtime.sendMessage({ type: "getRedirectSites" }),
      browser.runtime.sendMessage({ type: "getDailyAllowance" }),
      browser.runtime.sendMessage({ type: "getProductivityRatio" }),
      browser.runtime.sendMessage({ type: "getInactivityTimeout" }),
      browser.runtime.sendMessage({ type: "getDailyBalance" }),
      browser.storage.local.get("timeTracking")
    ]);

    const next = {
      limitedSites: limited.limitedSites || [],
      productiveSites: productive.productiveSites || [],
      redirectSites: redirects.redirectSites || [],
      dailyBonusSeconds: allowance.seconds ?? DEFAULT_DAILY_BONUS_SECONDS,
      productivityRatio: clampRatio(ratio.ratio),
      inactivityTimeoutSeconds: clampInactivityTimeoutSeconds(inactivity.seconds),
      balance: balance.balance || null,
      timeData: Object.values(tracking.timeTracking || {}) as TabTimeData[]
    };

    setState(next);
    setAllowanceMinutes(Math.round(next.dailyBonusSeconds / 60));
    setRatioInput(String(next.productivityRatio));
    setInactivityInput(String(next.inactivityTimeoutSeconds));
  }

  const topSites = useMemo(
    () => [...state.timeData].sort((a, b) => b.timeSpent - a.timeSpent).slice(0, 6),
    [state.timeData]
  );

  async function saveAllowance() {
    const minutes = Math.max(0, Number(allowanceMinutes) || 0);
    await browser.runtime.sendMessage({ type: "updateDailyAllowance", seconds: Math.round(minutes * 60) });
    setStatus("Daily allowance saved");
    await load();
  }

  async function saveRatio() {
    const ratio = clampRatio(ratioInput);
    await browser.runtime.sendMessage({ type: "updateProductivityRatio", ratio });
    setStatus("Earn ratio saved");
    await load();
  }

  async function saveInactivityTimeout() {
    const seconds = clampInactivityTimeoutSeconds(inactivityInput);
    await browser.runtime.sendMessage({ type: "updateInactivityTimeout", seconds });
    setStatus("Inactivity timeout saved");
    await load();
  }

  async function addSite() {
    const value = normalizeSitePattern(siteInput);
    if (!value) return;

    const key = activeTab === "limited" ? "limitedSites" : "productiveSites";
    const messageType = activeTab === "limited" ? "updateLimitedSites" : "updateProductiveSites";
    const existing = state[key];
    if (existing.some((site) => normalizeSitePattern(site) === value)) {
      setSiteInput("");
      return;
    }

    await browser.runtime.sendMessage({ type: messageType, sites: [...existing, value] });
    setSiteInput("");
    setStatus(`${value} added`);
    await load();
  }

  async function removeSite(index: number) {
    const key = activeTab === "limited" ? "limitedSites" : "productiveSites";
    const messageType = activeTab === "limited" ? "updateLimitedSites" : "updateProductiveSites";
    await browser.runtime.sendMessage({
      type: messageType,
      sites: state[key].filter((_, itemIndex) => itemIndex !== index)
    });
    setStatus("Site removed");
    await load();
  }

  async function addRedirect() {
    const name = redirectName.trim();
    const url = normalizeWebUrl(redirectUrl);
    if (!name || !url) {
      setStatus("Enter a name and a web address");
      return;
    }

    await browser.runtime.sendMessage({
      type: "updateRedirectSites",
      sites: [...state.redirectSites, { name, url }]
    });
    setRedirectName("");
    setRedirectUrl("");
    setStatus("Redirect added");
    await load();
  }

  async function removeRedirect(index: number) {
    await browser.runtime.sendMessage({
      type: "updateRedirectSites",
      sites: state.redirectSites.filter((_, itemIndex) => itemIndex !== index)
    });
    setStatus("Redirect removed");
    await load();
  }

  async function resetUsage() {
    if (!resetArmed) {
      setResetArmed(true);
      setStatus("Click reset again to confirm");
      return;
    }
    await browser.runtime.sendMessage({ type: "resetUsage" });
    setResetArmed(false);
    setStatus("Usage reset");
    await load();
  }

  const balance = state.balance;
  const remaining = balance ? Math.max(0, balance.total) : state.dailyBonusSeconds;
  const earned = balance ? balance.earned + balance.bonus : state.dailyBonusSeconds;

  return (
    <main className="options-shell">
      <section className="summary">
        <div>
          <div className="brand-row">
            <span className="brand-mark" />
            <span className="brand-name">Tab Time</span>
          </div>
          <h1>Settings</h1>
        </div>
        <div className="summary-grid">
          <div className="metric">
            <span>Available</span>
            <strong>{formatTime(remaining)}</strong>
          </div>
          <div className="metric">
            <span>Earned today</span>
            <strong>{formatTime(earned)}</strong>
          </div>
          <div className="metric">
            <span>Earn ratio</span>
            <strong>{state.productivityRatio}x</strong>
          </div>
          <div className="metric">
            <span>Idle stop</span>
            <strong>{state.inactivityTimeoutSeconds}s</strong>
          </div>
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>Balance</h2>
          {status ? <span className="status">{status}</span> : null}
        </div>
        <div className="control-grid">
          <label className="field">
            <span>Daily allowance</span>
            <div className="input-row">
              <input
                type="number"
                min="0"
                step="5"
                value={allowanceMinutes}
                onChange={(event) => setAllowanceMinutes(Number(event.target.value))}
              />
              <span>min</span>
              <button type="button" onClick={saveAllowance}>Save</button>
            </div>
          </label>
          <label className="field">
            <span>Productivity earn ratio</span>
            <div className="input-row">
              <input
                type="number"
                min="0"
                max="5"
                step="0.05"
                value={ratioInput}
                onChange={(event) => setRatioInput(event.target.value)}
              />
              <span>x</span>
              <button type="button" onClick={saveRatio}>Save</button>
            </div>
          </label>
          <label className="field">
            <span>Stop tracking after inactivity</span>
            <div className="input-row">
              <input
                type="number"
                min="10"
                max="3600"
                step="5"
                value={inactivityInput}
                onChange={(event) => setInactivityInput(event.target.value)}
              />
              <span>sec</span>
              <button type="button" onClick={saveInactivityTimeout}>Save</button>
            </div>
          </label>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h2>Sites</h2>
          <div className="tabs" role="tablist" aria-label="Site lists">
            <button className={activeTab === "limited" ? "active" : ""} onClick={() => setActiveTab("limited")}>Limited</button>
            <button className={activeTab === "productive" ? "active" : ""} onClick={() => setActiveTab("productive")}>Productive</button>
            <button className={activeTab === "redirects" ? "active" : ""} onClick={() => setActiveTab("redirects")}>Redirects</button>
          </div>
        </div>

        {activeTab === "redirects" ? (
          <>
            <div className="add-grid redirects">
              <input value={redirectName} onChange={(event) => setRedirectName(event.target.value)} placeholder="Name" />
              <input value={redirectUrl} onChange={(event) => setRedirectUrl(event.target.value)} placeholder="URL" onKeyDown={(event) => { if (event.key === "Enter") addRedirect(); }} />
              <button type="button" onClick={addRedirect}>Add</button>
            </div>
            <div className="list">
              {state.redirectSites.map((item, index) => (
                <div className="row" key={`${item.url}-${index}`}>
                  <div className="row-copy">
                    <strong>{item.name}</strong>
                    <span>{item.url}</span>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => removeRedirect(index)} aria-label={`Remove ${item.name}`}>x</button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="add-grid">
              <input
                value={siteInput}
                onChange={(event) => setSiteInput(event.target.value)}
                placeholder={activeTab === "limited" ? "reddit.com" : "github.com"}
                onKeyDown={(event) => { if (event.key === "Enter") addSite(); }}
              />
              <button type="button" onClick={addSite}>Add</button>
            </div>
            <div className="list">
              {state[activeTab === "limited" ? "limitedSites" : "productiveSites"].map((site, index) => (
                <div className="row" key={`${site}-${index}`}>
                  <span className="site-token">{favLetter(site)}</span>
                  <div className="row-copy">
                    <strong>{site}</strong>
                    <span>{activeTab === "limited" ? "Requires a session limit" : "Earns distracting-site balance"}</span>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => removeSite(index)} aria-label={`Remove ${site}`}>x</button>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h2>Top Today</h2>
          <button type="button" className={resetArmed ? "danger armed" : "danger"} onClick={resetUsage}>
            {resetArmed ? "Confirm reset" : "Reset usage"}
          </button>
        </div>
        <div className="list">
          {topSites.length ? topSites.map((item) => (
            <div className="row" key={item.url}>
              <span className="site-token">{favLetter(item.url)}</span>
              <div className="row-copy">
                <strong>{item.title || item.url}</strong>
                <span>{item.url}</span>
              </div>
              <span className="time">{formatTime(item.timeSpent)}</span>
            </div>
          )) : <div className="empty">No activity tracked today.</div>}
        </div>
      </section>
    </main>
  );
}
