import browser from "webextension-polyfill";
import {
  DEFAULT_LIMITED_SITES,
  DEFAULT_PRODUCTIVE_SITES,
  DEFAULT_REDIRECT_SITES
} from "./lib/constants";
import { getLocalDateKey } from "./lib/dates";
import { getHostname, isHostnameInList, isHostnameMatch } from "./lib/sites";
import {
  ActiveLimits,
  DailyBalance,
  TabTimeData,
  TimeTrackingData,
  WeeklyHistory,
  clampInactivityTimeoutSeconds,
  clampRatio,
  ensureDefaultSettings,
  getDailyBonusSeconds,
  getInactivityTimeoutSeconds,
  getProductivityRatio
} from "./lib/storage";
import { startSelfUpdate } from "./self-update";
import { isVideoPlaying, startUsageBridge } from "./usage-bridge";

startSelfUpdate();
startUsageBridge();

let currentTabId: number | null = null;
let startTime: number = Date.now();
let lastUserActivityAt: number = Date.now();
let inactivityTimeoutMs = 60 * 1000;

async function refreshInactivityTimeout() {
  inactivityTimeoutMs = (await getInactivityTimeoutSeconds()) * 1000;
}

function wasInactiveBefore(now: number): boolean {
  return now - lastUserActivityAt > inactivityTimeoutMs;
}

function markUserActivity(tabId?: number) {
  const now = Date.now();
  const wasInactive = wasInactiveBefore(now);
  lastUserActivityAt = now;

  if (typeof tabId === "number") {
    currentTabId = tabId;
  }
  if (wasInactive || currentTabId === null) {
    startTime = now;
  }
}

// Load existing data
async function loadData(): Promise<TimeTrackingData> {
  const result = await browser.storage.local.get("timeTracking");
  return result.timeTracking || {};
}

// Save data
async function saveData(data: TimeTrackingData) {
  await browser.storage.local.set({ timeTracking: data });
}

// Update time for current tab
async function updateCurrentTabTime() {
  if (currentTabId === null) return;

  const now = Date.now();
  const capturedStart = startTime;
  // Watching a video is use, though nothing is pressed.
  const activeUntil = isVideoPlaying(currentTabId) ? now : lastUserActivityAt + inactivityTimeoutMs;
  const trackedUntil = Math.min(now, activeUntil);
  startTime = now;

  const timeSpent = Math.floor((trackedUntil - capturedStart) / 1000);

  if (timeSpent > 0) {
    const data = await loadData();
    const tab = await browser.tabs.get(currentTabId);
    const url = getHostname(tab.url) || tab.url || "unknown";

    if (!data[url]) {
      data[url] = {
        url,
        title: tab.title || "Untitled",
        timeSpent: 0,
        lastActive: now
      };
    }

    data[url].timeSpent += timeSpent;
    data[url].lastActive = now;
    data[url].title = tab.title || data[url].title;

    await saveData(data);
  }
}

// Track active tab changes
browser.tabs.onActivated.addListener(async (activeInfo) => {
  await updateCurrentTabTime();
  currentTabId = activeInfo.tabId;
  startTime = Date.now();
  markUserActivity(activeInfo.tabId);
});

// Track tab updates (URL changes)
browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (tabId === currentTabId && changeInfo.url) {
    await updateCurrentTabTime();
    startTime = Date.now();
  }
});

// Track window focus changes
browser.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === browser.windows.WINDOW_ID_NONE) {
    await updateCurrentTabTime();
    currentTabId = null;
  } else {
    const tabs = await browser.tabs.query({ active: true, windowId });
    if (tabs[0]) {
      currentTabId = tabs[0].id || null;
      startTime = Date.now();
      markUserActivity(currentTabId || undefined);
    }
  }
});

// Initialize on startup
browser.runtime.onStartup.addListener(async () => {
  await refreshInactivityTimeout();
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  if (tabs[0]) {
    currentTabId = tabs[0].id || null;
    startTime = Date.now();
  }
  await handleDayTransition();
});

// Initialize on install
browser.runtime.onInstalled.addListener(async () => {
  await refreshInactivityTimeout();
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  if (tabs[0]) {
    currentTabId = tabs[0].id || null;
    startTime = Date.now();
  }

  await ensureDefaultSettings();

  await handleDayTransition();
});

refreshInactivityTimeout();

// Update time periodically (every 10 seconds)
setInterval(updateCurrentTabTime, 10000);

// Check balance and update daily bonus
async function checkAndUpdateDailyBalance() {
  const today = getLocalDateKey();
  const result = await browser.storage.local.get(["dailyBalance", "timeTracking", "productiveSites", "limitedSites", "dailyBonusSeconds", "productivityRatio"]);
  const dailyBonusSeconds = typeof result.dailyBonusSeconds === "number"
    ? result.dailyBonusSeconds
    : await getDailyBonusSeconds();
  const productivityRatio = clampRatio(result.productivityRatio);

  const dailyBalance: DailyBalance = result.dailyBalance || {
    date: today,
    earned: 0,
    spent: 0,
    bonus: dailyBonusSeconds,
    ratio: productivityRatio,
    total: dailyBonusSeconds
  };

  // Reset if new day — skip recalculation to avoid using stale timeTracking
  if (dailyBalance.date !== today) {
    dailyBalance.date = today;
    dailyBalance.earned = 0;
    dailyBalance.spent = 0;
    dailyBalance.bonus = dailyBonusSeconds;
    dailyBalance.ratio = productivityRatio;
    dailyBalance.total = dailyBonusSeconds;
    await browser.storage.local.set({
      dailyBalance,
      ...(typeof result.dailyBonusSeconds === "number" ? {} : { dailyBonusSeconds: dailyBonusSeconds }),
      ...(typeof result.productivityRatio === "number" ? {} : { productivityRatio })
    });
    return dailyBalance;
  }

  // Calculate earned and spent from today's tracking
  const timeTracking = result.timeTracking || {};
  const productiveSites = result.productiveSites || DEFAULT_PRODUCTIVE_SITES;
  const limitedSites = result.limitedSites || DEFAULT_LIMITED_SITES;

  let productiveTime = 0;
  let distractingTime = 0;

  for (const item of Object.values(timeTracking) as TabTimeData[]) {
    if (isHostnameInList(item.url, productiveSites)) {
      productiveTime += item.timeSpent;
    }
    if (isHostnameInList(item.url, limitedSites)) {
      distractingTime += item.timeSpent;
    }
  }

  dailyBalance.bonus = dailyBonusSeconds;
  dailyBalance.ratio = productivityRatio;
  dailyBalance.earned = Math.floor(productiveTime * productivityRatio);
  dailyBalance.spent = distractingTime;
  dailyBalance.total = dailyBalance.bonus + dailyBalance.earned - dailyBalance.spent;

  await browser.storage.local.set({
    dailyBalance,
    ...(typeof result.dailyBonusSeconds === "number" ? {} : { dailyBonusSeconds: dailyBonusSeconds }),
    ...(typeof result.productivityRatio === "number" ? {} : { productivityRatio })
  });
  return dailyBalance;
}

// Check if site can be accessed
async function canAccessSite(hostname: string): Promise<{ allowed: boolean; reason?: string; cooldownEnd?: number }> {
  const result = await browser.storage.local.get(["dailyBalance", "limitedSites"]);
  const limitedSites = result.limitedSites || DEFAULT_LIMITED_SITES;
  
  // Check if it's a limited site
  const isLimited = isHostnameInList(hostname, limitedSites);
  
  if (!isLimited) {
    return { allowed: true };
  }
  
  // Check balance
  const dailyBalance = await checkAndUpdateDailyBalance();
  
  if (dailyBalance.total <= 0) {
    return { 
      allowed: false, 
      reason: "Insufficient balance. Earn more time by being productive!" 
    };
  }
  
  return { allowed: true };
}

// Consolidated day transition: archive old day, then reset tracking and update today
let isHandlingDayTransition = false;

async function handleDayTransition() {
  if (isHandlingDayTransition) return;
  isHandlingDayTransition = true;

  try {
    const now = new Date();
    const today = getLocalDateKey(now);
    const result = await browser.storage.local.get([
      "weeklyHistory", "limitedSites", "productiveSites", "lastHistoryUpdate", "timeTracking"
    ]);

    const timeTracking = result.timeTracking || {};
    const weeklyHistory: WeeklyHistory = result.weeklyHistory || {};
    const limitedSites = result.limitedSites || DEFAULT_LIMITED_SITES;
    const productiveSites = result.productiveSites || DEFAULT_PRODUCTIVE_SITES;
    const lastUpdate = result.lastHistoryUpdate;

    let totalTime = 0;
    let productiveTime = 0;
    let distractingTime = 0;

    for (const item of Object.values(timeTracking) as TabTimeData[]) {
      totalTime += item.timeSpent;
      if (isHostnameInList(item.url, productiveSites)) {
        productiveTime += item.timeSpent;
      }
      if (isHostnameInList(item.url, limitedSites)) {
        distractingTime += item.timeSpent;
      }
    }

    if (lastUpdate && lastUpdate !== today) {
      // New day: archive previous day's stats before resetting
      weeklyHistory[lastUpdate] = {
        date: lastUpdate,
        totalTime,
        productiveTime,
        distractingTime
      };

      await browser.storage.local.set({
        timeTracking: {},
        lastHistoryUpdate: today,
        weeklyHistory
      });
    } else {
      // Same day: update today's entry without resetting
      if (!lastUpdate) {
        await browser.storage.local.set({ lastHistoryUpdate: today });
      }

      weeklyHistory[today] = {
        date: today,
        totalTime,
        productiveTime,
        distractingTime
      };

      await browser.storage.local.set({ weeklyHistory });
    }

    // Clean up old entries (keep only last 30 days)
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const cutoffDate = getLocalDateKey(thirtyDaysAgo);
    const cleaned = { ...weeklyHistory };
    let hasCleaned = false;
    for (const date in cleaned) {
      if (date < cutoffDate) {
        delete cleaned[date];
        hasCleaned = true;
      }
    }
    if (hasCleaned) {
      await browser.storage.local.set({ weeklyHistory: cleaned });
    }
  } finally {
    isHandlingDayTransition = false;
  }
}

// Initialize daily balance
checkAndUpdateDailyBalance();
setInterval(checkAndUpdateDailyBalance, 60000);

// Handle day transition every minute
setInterval(handleDayTransition, 60000);

// Initialize history on startup
handleDayTransition();

// Check time limits every second
setInterval(checkTimeLimits, 1000);

// Track which limits are being processed to prevent duplicate actions
const processingLimits = new Set<string>();

async function checkTimeLimits() {
  const result = await browser.storage.local.get(["activeLimits", "productiveSites", "redirectSites"]);
  const activeLimits: ActiveLimits = result.activeLimits || {};
  const productiveSites = result.productiveSites || DEFAULT_PRODUCTIVE_SITES;
  const redirectSites = result.redirectSites || DEFAULT_REDIRECT_SITES;
  const now = Date.now();
  
  for (const [hostname, limit] of Object.entries(activeLimits)) {
    // Skip if already processing this hostname
    if (processingLimits.has(hostname)) {
      continue;
    }
    
    if (now >= limit.endTime) {
      // Mark as processing
      processingLimits.add(hostname);
      
      // Check if this is a productive site
      const isProductive = isHostnameInList(hostname, productiveSites);
      
      if (isProductive) {
        // For productive sites, send message to show popup instead of closing
        const tabs = await browser.tabs.query({});
        let messageSent = false;
        
        for (const tab of tabs) {
          if (tab.url && tab.id && isHostnameMatch(getHostname(tab.url), hostname)) {
            try {
              await browser.tabs.sendMessage(tab.id, { 
                type: "showProductiveTimeUpPopup" 
              });
              messageSent = true;
              console.log(`Sent productive time-up popup to tab ${tab.id} for ${hostname}`);
            } catch (error) {
              console.log(`Could not send message to tab ${tab.id}:`, error);
            }
          }
        }
        
        if (messageSent) {
          // Remove the limit for productive sites after showing popup
          delete activeLimits[hostname];
          await browser.storage.local.set({ activeLimits });
          console.log(`Removed time limit for productive site: ${hostname}`);
        }
      } else {
        const isYouTube = isHostnameMatch(hostname, "youtube.com");
        const tabs = await browser.tabs.query({});
        const matchingTabs = tabs.filter(tab => tab.id && isHostnameMatch(getHostname(tab.url), hostname));

        if (isYouTube) {
          // Keep YouTube alive so playback can continue, but move the user away from it.
          const target = redirectSites[Math.floor(Math.random() * redirectSites.length)] || DEFAULT_REDIRECT_SITES[0];
          for (const tab of matchingTabs) {
            if (!tab.active || typeof tab.windowId !== "number") continue;
            try {
              await browser.tabs.create({
                url: target.url,
                active: true,
                windowId: tab.windowId
              });
              console.log(`Moved active YouTube tab ${tab.id} to the background for ${hostname}`);
            } catch (error) {
              console.log(`Could not background YouTube tab ${tab.id}:`, error);
            }
          }
        } else {
          // For distracting sites, close all tabs with this hostname.
          for (const tab of matchingTabs) {
            try {
              await browser.tabs.remove(tab.id!);
              console.log(`Closed distracting site tab ${tab.id} for ${hostname}`);
            } catch (error) {
              console.log(`Could not close tab ${tab.id}:`, error);
            }
          }
        }
        
        // Remove the limit after handling tabs.
        delete activeLimits[hostname];
        await browser.storage.local.set({ activeLimits });
        console.log(`Removed time limit for distracting site: ${hostname}`);
      }
      
      // Remove from processing set after a delay
      setTimeout(() => {
        processingLimits.delete(hostname);
      }, 2000);
    }
  }
}

// Listen for messages from popup
browser.runtime.onMessage.addListener(async (message, sender) => {
  if (message.type === "userActivity") {
    markUserActivity(sender.tab?.id);
    return { success: true };
  }

  if (message.type === "closeTab") {
    if (sender.tab?.id !== undefined) await browser.tabs.remove(sender.tab.id);
    return { success: true };
  }

  if (message.type === "getLimitedSites") {
    const result = await browser.storage.local.get("limitedSites");
    return { limitedSites: result.limitedSites || DEFAULT_LIMITED_SITES };
  }
  
  if (message.type === "updateLimitedSites") {
    await browser.storage.local.set({ limitedSites: message.sites });
    return { success: true };
  }

  if (message.type === "getProductiveSites") {
    const result = await browser.storage.local.get("productiveSites");
    return { productiveSites: result.productiveSites || DEFAULT_PRODUCTIVE_SITES };
  }

  if (message.type === "updateProductiveSites") {
    await browser.storage.local.set({ productiveSites: message.sites });
    return { success: true };
  }

  if (message.type === "getRedirectSites") {
    const result = await browser.storage.local.get("redirectSites");
    return { redirectSites: result.redirectSites || DEFAULT_REDIRECT_SITES };
  }

  if (message.type === "updateRedirectSites") {
    await browser.storage.local.set({ redirectSites: message.sites });
    return { success: true };
  }

  if (message.type === "getActiveLimits") {
    const result = await browser.storage.local.get("activeLimits");
    return { activeLimits: result.activeLimits || {} };
  }

  if (message.type === "getWeeklyHistory") {
    const result = await browser.storage.local.get("weeklyHistory");
    return { weeklyHistory: result.weeklyHistory || {} };
  }

  if (message.type === "getDailyBalance") {
    const balance = await checkAndUpdateDailyBalance();
    return { balance };
  }

  if (message.type === "getDailyAllowance") {
    const seconds = await getDailyBonusSeconds();
    return { seconds };
  }

  if (message.type === "updateDailyAllowance") {
    const seconds = Math.max(0, Math.floor(Number(message.seconds) || 0));
    await browser.storage.local.set({ dailyBonusSeconds: seconds });
    const balance = await checkAndUpdateDailyBalance();
    return { success: true, balance, seconds };
  }

  if (message.type === "getProductivityRatio") {
    const ratio = await getProductivityRatio();
    return { ratio };
  }

  if (message.type === "updateProductivityRatio") {
    const ratio = clampRatio(message.ratio);
    await browser.storage.local.set({ productivityRatio: ratio });
    const balance = await checkAndUpdateDailyBalance();
    return { success: true, balance, ratio };
  }

  if (message.type === "getInactivityTimeout") {
    const seconds = await getInactivityTimeoutSeconds();
    return { seconds };
  }

  if (message.type === "updateInactivityTimeout") {
    const seconds = clampInactivityTimeoutSeconds(message.seconds);
    await browser.storage.local.set({ inactivityTimeoutSeconds: seconds });
    inactivityTimeoutMs = seconds * 1000;
    return { success: true, seconds };
  }

  if (message.type === "resetUsage") {
    const dailyBonusSeconds = await getDailyBonusSeconds();
    const productivityRatio = await getProductivityRatio();
    const today = getLocalDateKey();
    await browser.storage.local.set({
      timeTracking: {},
      dailyBalance: {
        date: today,
        earned: 0,
        spent: 0,
        bonus: dailyBonusSeconds,
        ratio: productivityRatio,
        total: dailyBonusSeconds
      },
      weeklyHistory: {},
      activeLimits: {},
      lastHistoryUpdate: today
    });
    return { success: true };
  }

  if (message.type === "canAccessSite") {
    const result = await canAccessSite(message.hostname);
    return result;
  }
  
});
