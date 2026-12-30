export const OFFICIAL_SITE_URL =
  "https://ds-transportes-wms-ds-transportes.vercel.app";

export function getSiteOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, "");
  }
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_APP_URL;
  if (configured && configured.trim()) {
    return configured.trim().replace(/\/+$/, "");
  }
  return OFFICIAL_SITE_URL;
}

export function getOfficialSiteUrl(path = ""): string {
  const base = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_APP_URL ||
    OFFICIAL_SITE_URL
  )
    .trim()
    .replace(/\/+$/, "");
  if (!path) return base;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export function getAuthRedirectUrl(path = "/login"): string {
  const origin = getSiteOrigin();
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}
