// Existing installations may have the original "Hall Pass" default in
// their environment or organisation row. Preserve other configured names.
function customName(name?: string | null) {
  const trimmed = name?.trim();
  return trimmed && !/^hall\s+pass$/i.test(trimmed) ? trimmed : null;
}

export const brandName = customName(process.env.NEXT_PUBLIC_BRAND_NAME) ?? "HallPass";

export function organisationBrand(name?: string | null) {
  return customName(name) ?? brandName;
}

export const appTimezone = process.env.APP_TIMEZONE ?? "Europe/London";

/**
 * Stand design approvals are hidden for now (owner decision 2026-09-24): the
 * module stays in the codebase but is not offered in navigation, dashboards,
 * reports, invites, My Work or the daily chasers. Set STANDS_ENABLED=1 to
 * switch it back on.
 */
export const standsEnabled = process.env.STANDS_ENABLED === "1";
