export function getHostname(url?: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function normalizeSitePattern(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return "";

  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`).hostname.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "");
  }
}

/** A web address from what was typed, or "" if it is not one. */
export function normalizeWebUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return /^https?:$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function isHostnameMatch(hostname: string, sitePattern: string): boolean {
  const host = normalizeSitePattern(hostname);
  const pattern = normalizeSitePattern(sitePattern);
  if (!host || !pattern) return false;
  return host === pattern || host.endsWith(`.${pattern}`);
}

export function isHostnameInList(hostname: string, sites: string[]): boolean {
  return sites.some((site) => isHostnameMatch(hostname, site));
}

export function hostLabel(host: string): string {
  return normalizeSitePattern(host);
}

export function favLetter(host: string): string {
  const base = hostLabel(host).split(".")[0];
  return base ? base[0].toUpperCase() : "?";
}
