import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signInAs } from "./helpers";

for (const role of ["marketing", "ops"] as const) {
  test(`${role} can plan independent work, resolve a blocker and submit private proof`, async ({
    page,
    baseURL,
  }) => {
    const sql = postgres(
      process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/hallpass",
      { max: 1 },
    );
    const code = "TW" + String(Date.now()).slice(-8);
    const [event] =
      await sql`insert into editions (event_id,venue_id,name,code,build_start,build_end,open_start,open_end,breakdown_end)
 select event_id,venue_id,'Team rehearsal',${code},'2030-10-01','2030-10-04','2030-10-05','2030-10-07','2030-10-08' from editions where code='BIRM27' returning id`;
    try {
      const ops = role === "ops";
      const url = `${baseURL}/${code}/${ops ? "operations" : "marketing"}`;
      const title = ops ? "Stage lighting check" : "Exhibitor newsletter";
      const main = page.getByRole("main"),
        dialog = page.getByRole("dialog");
      await signInAs(page.context(), role + "@media10.test", baseURL!);
      if (ops) await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(url);
      await main.getByRole("button", { name: ops ? "Add job" : "Add campaign" }).click();
      await dialog.locator("[name=title]").fill(title);
      await dialog.locator("[name=due]").fill("2030-10-02");
      await dialog.locator("[name=category]").selectOption(ops ? "Installation" : "Email");
      if (ops) await dialog.locator("[name=location]").fill("Hall 2");
      await dialog.getByRole("button", { name: ops ? "Save job" : "Save campaign" }).click();
      await expect(dialog).toHaveCount(0);
      const row = main.getByRole("listitem").filter({ hasText: title });
      await expect(row).toBeVisible();
      await main.getByText("Workload", { exact: true }).click();
      await expect(main.getByLabel("Workload by owner")).toContainText("1 active");
      await main.getByText(ops ? "Run sheet" : "Campaign schedule", { exact: true }).click();
      const downloadEvent = page.waitForEvent("download");
      await main.getByText("Export Excel").click();
      const workbook = await downloadEvent;
      expect(await workbook.failure()).toBeNull();
      await main.getByText(title, { exact: true }).click();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
        .toBe(true);
      await row.getByText("Update plan").click();
      await row.locator("[name=blocker]").fill("Waiting for approval");
      await row.getByText("Save plan").click();
      await expect(row.getByText(/Waiting for approval/)).toBeVisible();
      await expect(row.getByText("Mark delivered")).toHaveCount(0);
      await page.goto(`${baseURL}/${code}/calendar?m=2030-10&view=month&f=${role}`);
      await main
        .getByRole("link", { name: new RegExp(title) })
        .first()
        .click();
      await row.getByText("Update plan").click();
      await row.locator("[name=blocker]").fill("");
      await row.getByText("Save plan").click();
      const proof = row.locator("input[type=file]");
      await proof.setInputFiles({
        name: "receipt.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("bad"),
      });
      await row.getByText("Mark delivered").click();
      await expect(row.getByRole("alert")).toContainText("JPEG");
      await proof.setInputFiles({
        name: "receipt.png",
        mimeType: "image/png",
        buffer: await page.screenshot(),
      });
      await row.getByText("Mark delivered").click();
      const link = row.getByText(/Download proof/);
      await expect(link).toBeVisible();
      const download = new URL((await link.getAttribute("href"))!, baseURL).href;
      expect((await page.request.get(download)).status()).toBe(200);
      await signInAs(page.context(), "sales@media10.test", baseURL!);
      expect((await page.request.get(download)).status()).toBe(404);
      await page.goto(url);
      await expect(main.getByRole("button", { name: /Add campaign|Add job/ })).toHaveCount(0);
      await main.getByLabel("Filter by status").selectOption("all");
      await expect(main).not.toContainText(title);
    } finally {
      await sql`update editions set status='archived' where id=${event.id}`;
      await sql.end();
    }
  });
}
