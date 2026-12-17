// Retry after outages. HallPass deduplicates per London day.
const london = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  hourCycle: "h23",
});
let completed = "";
async function check() {
  const now = london.format(new Date());
  const day = now.slice(0, 10);
  if (completed === day || Number(now.slice(-2)) < 7) return;
  try {
    const result = await fetch("http://web:3000/api/cron/daily?only=safety", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + process.env.CRON_SECRET },
      signal: AbortSignal.timeout(90000),
    });
    if (!result.ok || !(await result.json()).ok) throw new Error();
    completed = day;
    console.log("Safety reminders checked", day);
  } catch {
    console.warn("Safety check unavailable, retrying in 15 minutes");
  }
}
await check();
setInterval(check, 900000);
