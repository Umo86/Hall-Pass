export const demoOrg = "38271ad4-8064-49c3-9a10-2857cf3a9650";
export const demoTeams = [
  ["sales", "Sales", "sales"],
  ["marketing", "Marketing", "marketing"],
  ["operations", "Operations", "ops"],
  ["content", "Content", "marketing"],
  ["administration", "Administration", "viewer"],
  ["finance", "Finance", "event_director"],
  ["safety", "Health and Safety", "ops"],
  ["management", "Senior management", "event_director"],
] as const;
export function teamEmail(id: string) {
  return id + "@departments.hallpass.test";
}
export function reservedDemo(email: string) {
  return email.trim().toLowerCase().endsWith("@departments.hallpass.test");
}
export function demosOpen(env: Record<string, string | undefined> = process.env, now = Date.now()) {
  return (
    !env.DEMO_LOGIN_PASSWORD &&
    (env.HALLPASS_DEMO_KEY?.length ?? 0) >= 32 &&
    Date.parse(env.HALLPASS_DEMO_UNTIL ?? "") > now
  );
}
