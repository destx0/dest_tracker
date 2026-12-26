import browser from "webextension-polyfill";
import {
  DEFAULT_DAILY_BONUS_SECONDS,
  DEFAULT_INACTIVITY_TIMEOUT_SECONDS,
  DEFAULT_LIMITED_SITES,
  DEFAULT_PRODUCTIVE_SITES,
  DEFAULT_PRODUCTIVITY_RATIO,
  DEFAULT_REDIRECT_SITES
} from "./constants";

export interface TabTimeData {
  url: string;
  title: string;
  timeSpent: number;
  lastActive: number;
}

export interface TimeTrackingData {
  [key: string]: TabTimeData;
}

export interface TimeLimit {
  endTime: number;
  seconds: number;
}

export interface ActiveLimits {
  [hostname: string]: TimeLimit;
}

export interface RedirectSite {
  name: string;
  url: string;
}

export interface DailyHistory {
  date: string;
  totalTime: number;
  productiveTime: number;
  distractingTime: number;
}

export interface WeeklyHistory {
  [date: string]: DailyHistory;
}

export interface DailyBalance {
  date: string;
  earned: number;
  spent: number;
  bonus: number;
  ratio: number;
  total: number;
}

export interface TabTimeSettings {
  limitedSites: string[];
  productiveSites: string[];
  redirectSites: RedirectSite[];
  dailyBonusSeconds: number;
  productivityRatio: number;
  inactivityTimeoutSeconds: number;
}

export function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function clampRatio(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_PRODUCTIVITY_RATIO;
  return Math.max(0, Math.min(5, numeric));
}

export function clampInactivityTimeoutSeconds(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_INACTIVITY_TIMEOUT_SECONDS;
  return Math.max(10, Math.min(60 * 60, Math.floor(numeric)));
}

export async function getDailyBonusSeconds(): Promise<number> {
  const result = await browser.storage.local.get("dailyBonusSeconds");
  return readNumber(result.dailyBonusSeconds, DEFAULT_DAILY_BONUS_SECONDS);
}

export async function getProductivityRatio(): Promise<number> {
  const result = await browser.storage.local.get("productivityRatio");
  return clampRatio(result.productivityRatio);
}

export async function getInactivityTimeoutSeconds(): Promise<number> {
  const result = await browser.storage.local.get("inactivityTimeoutSeconds");
  return clampInactivityTimeoutSeconds(result.inactivityTimeoutSeconds);
}

export async function getSettings(): Promise<TabTimeSettings> {
  const result = await browser.storage.local.get([
    "limitedSites",
    "productiveSites",
    "redirectSites",
    "dailyBonusSeconds",
    "productivityRatio",
    "inactivityTimeoutSeconds"
  ]);

  return {
    limitedSites: Array.isArray(result.limitedSites) ? result.limitedSites : DEFAULT_LIMITED_SITES,
    productiveSites: Array.isArray(result.productiveSites) ? result.productiveSites : DEFAULT_PRODUCTIVE_SITES,
    redirectSites: Array.isArray(result.redirectSites) ? result.redirectSites : DEFAULT_REDIRECT_SITES,
    dailyBonusSeconds: readNumber(result.dailyBonusSeconds, DEFAULT_DAILY_BONUS_SECONDS),
    productivityRatio: clampRatio(result.productivityRatio),
    inactivityTimeoutSeconds: clampInactivityTimeoutSeconds(result.inactivityTimeoutSeconds)
  };
}

export async function ensureDefaultSettings(): Promise<void> {
  const result = await browser.storage.local.get([
    "limitedSites",
    "productiveSites",
    "redirectSites",
    "dailyBonusSeconds",
    "productivityRatio",
    "inactivityTimeoutSeconds"
  ]);
  const patch: Partial<TabTimeSettings> = {};

  if (!Array.isArray(result.limitedSites)) patch.limitedSites = DEFAULT_LIMITED_SITES;
  if (!Array.isArray(result.productiveSites)) patch.productiveSites = DEFAULT_PRODUCTIVE_SITES;
  if (!Array.isArray(result.redirectSites)) patch.redirectSites = DEFAULT_REDIRECT_SITES;
  if (typeof result.dailyBonusSeconds !== "number") patch.dailyBonusSeconds = DEFAULT_DAILY_BONUS_SECONDS;
  if (typeof result.productivityRatio !== "number") patch.productivityRatio = DEFAULT_PRODUCTIVITY_RATIO;
  if (typeof result.inactivityTimeoutSeconds !== "number") patch.inactivityTimeoutSeconds = DEFAULT_INACTIVITY_TIMEOUT_SECONDS;

  if (Object.keys(patch).length > 0) {
    await browser.storage.local.set(patch);
  }
}
