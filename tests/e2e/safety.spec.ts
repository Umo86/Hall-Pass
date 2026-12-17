import { test, expect } from "@playwright/test";
import { signInAs } from "./helpers";
import postgres from "postgres";
test("a separate reviewer returns and approves a revision, then an edit supersedes approval", async ({
  page,
  baseURL,
}) => {
  const sql = postgres(
    process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/hallpass",
    { max: 1 },
  );
  const code = "RA" + String(Date.now()).slice(-8);
  const [event] =
    await sql`insert into editions (event_id,venue_id,name,code,build_start,build_end,open_start,open_end,breakdown_end)
 select event_id,venue_id,'Safety rehearsal',${code},'2030-10-01','2030-10-04','2030-10-05','2030-10-07','2030-10-08' from editions where code='BIRM27' returning id`;
  try {
    const visit = async (role: string) => {
      await signInAs(page.context(), role + "@media10.test", baseURL!);
      return page.goto(`${baseURL}/${code}/safety`);
    };
    const main = page.getByRole("main"),
      dialog = page.getByRole("dialog"),
      row = main.getByRole("article");
    await visit("ops");
    await main.getByText("New record").click();
    for (const [name, value] of Object.entries({
      title: "Rehearsal",
      location: "Hall A",
      people: "Crew",
      hazard: "Example hazard",
      controls: "Example controls",
      actions: "Example review",
      responsible: "Test lead",
      reviewDate: "2030-10-02",
      likelihood: "4",
      severity: "5",
      afterLikelihood: "2",
      afterSeverity: "3",
    }))
      await dialog.locator(`[name=${name}]`).fill(value);
    const submit = async () => {
      await dialog.getByText("Submit for review").click();
      await expect(dialog).toHaveCount(0);
      await expect(row).toContainText("Awaiting review");
    };
    await submit();
    const alerts = async () =>
      sql`select u.email, n.title from notifications n join users u on u.id=n.user_id where n.edition_id=${event.id} and n.kind='safety_review'`;
    const requested = await alerts();
    expect(requested.map((r) => r.email)).toContain("admin@media10.test");
    expect(requested.map((r) => r.email)).not.toContain("ops@media10.test");
    await row.getByText("Review details and history").click();
    await expect(row.getByText("Approve version")).toHaveCount(0);
    const review = async (approve: boolean) => {
      await visit("admin");
      await row.getByText("Review details and history").click();
      await row.getByLabel("Review notes").fill(approve ? "Rehearsal reviewed" : "Change location");
      await row.getByRole("checkbox").check();
      await row.getByText(approve ? "Approve version" : "Request changes").click();
      await expect(row).toContainText(approve ? "Approved" : "Changes requested");
    };
    await review(false);
    expect(await alerts()).toContainEqual({
      email: "ops@media10.test",
      title: code + " · Safety changes requested",
    });
    await visit("ops");
    await row.getByText("Revise record").click();
    await dialog.getByLabel("Location").fill("Hall B");
    await submit();
    await review(true);
    for (const type of ["Excel", "PDF"]) {
      const saving = page.waitForEvent("download", { timeout: 15000 });
      await main.getByRole("link", { name: "Export " + type }).click();
      const download = await saving;
      expect(await download.failure()).toBeNull();
      const stream = await download.createReadStream();
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      expect(Buffer.concat(chunks).subarray(0, 2).toString()).toBe(type === "PDF" ? "%P" : "PK");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await visit("ops");
    await row.getByText("Revise record").click();
    await dialog.getByLabel("Location").fill("Hall C");
    await submit();
    await expect(row).toContainText("Version 3");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const history =
      await sql`select version,status,digest from safety_records where edition_id=${event.id} order by sequence`;
    expect(history.map((r) => r.status)).toEqual([
      "pending",
      "returned",
      "pending",
      "approved",
      "pending",
    ]);
    expect(history[2].digest).toBe(history[3].digest);
    expect(history[4].digest).not.toBe(history[3].digest);
    await visit("sales");
    expect(
      (await page.request.get(`${baseURL}/api/exports/safety/${code}?kind=pdf`)).status(),
    ).toBe(404);
    await expect(page.getByText("Rehearsal", { exact: true })).toHaveCount(0);
    await sql`update editions set status='archived' where id=${event.id}`;
    await visit("ops");
    await expect(main.getByText("New record")).toHaveCount(0);
  } finally {
    await sql`update editions set status='archived' where id=${event.id}`;
    await sql.end();
  }
});
