import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { signInAs } from "./helpers";
test("Super admin oversight, requests and scoped department updates", async ({ page, baseURL }) => {
  test.setTimeout(180000);
  const sql = postgres(
    process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/hallpass",
    { max: 1 },
  );
  const code = "DEP" + String(Date.now()).slice(-8);
  const [event] = await sql.unsafe(
    "insert into editions(event_id,venue_id,name,code,build_start,build_end,open_start,open_end,breakdown_end) select event_id,venue_id,'Departments rehearsal',$1,'2030-10-01','2030-10-04','2030-10-05','2030-10-07','2030-10-08' from editions where code='BIRM27' returning id",
    [code],
  );
  try {
    const visit = async (role: string) => {
      await signInAs(page.context(), role + "@media10.test", baseURL!);
      await page.goto("/" + code + "/dashboard");
    };
    await visit("admin");
    const panel = page.locator("#departments"),
      content = panel
        .locator("details")
        .filter({ has: page.locator("summary", { hasText: "Content" }) });
    await expect(panel).toContainText("Administration", { timeout: 30000 });
    await content.locator("summary").click();
    await content.getByRole("checkbox").first().check();
    await content.locator("select").selectOption({ label: "Operations" });
    await content.locator("textarea").fill("Confirm stage power");
    await content.getByRole("button", { name: "Save Content setup" }).click();
    await expect(content.locator("summary")).toContainText("Waiting on Operations", {
      timeout: 15000,
    });
    await page.reload();
    await expect(content.locator("summary")).toContainText("1/4");
    await page.setViewportSize({ width: 390, height: 844 });
    await content.locator("summary").click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await visit("sales");
    await expect(panel.getByRole("button", { name: "Save Content setup" })).toHaveCount(0);
    await sql.unsafe("update editions set status='archived' where id=$1", [event.id]);
    await visit("admin");
    await expect(panel.locator("button[type=submit]")).toHaveCount(0);
  } finally {
    await sql.unsafe("update editions set status='archived' where id=$1", [event.id]);
    await sql.end();
  }
});
