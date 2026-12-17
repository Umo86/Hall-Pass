import { test, expect } from "@playwright/test";
import { signInAs } from "./helpers";
import postgres from "postgres";
test("supplier uploads requested evidence, Sales cannot download it, and review clears the job", async ({
  page,
  baseURL,
}) => {
  const sql = postgres(
    process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/hallpass",
    { max: 1 },
  );
  const code = "DOC" + String(Date.now()).slice(-8);
  const [event] = await sql.unsafe(
    "insert into editions(event_id,venue_id,name,code,build_start,build_end,open_start,open_end,breakdown_end) select event_id,venue_id,'Document rehearsal',$1,'2030-10-01','2030-10-04','2030-10-05','2030-10-07','2030-10-08' from editions where code='BIRM27' returning id",
    [code],
  );
  const partner = "print@bigprint.test";
  try {
    await sql.unsafe(
      "insert into external_grants(user_id,invited_email,organisation_id,edition_id,role,scope_type,scope_id,invite_token_hash,accepted_at) select user_id,invited_email,organisation_id,$1,role,scope_type,scope_id,gen_random_uuid()::text,now() from external_grants where invited_email=$2 and accepted_at is not null limit 1",
      [event.id, partner],
    );
    await sql.unsafe(
      "insert into sale_handovers(edition_id,source,source_id,seller_id,company,product,benefit,team,due,status,owner_id) select $1,'team',gen_random_uuid(),id,'StageCo','Team','Stage job','ops','2030-10-04','accepted',id from users where email='ops@media10.test'",
      [event.id],
    );
    const visit = async (email: string, path: string) => {
      await signInAs(page.context(), email, baseURL!);
      await page.goto(path);
    };
    const safety = "/" + code + "/safety";
    await visit("admin@media10.test", safety);
    await page.getByText("New record", { exact: true }).click();
    const d = page.getByRole("dialog");
    await d.locator("select").first().selectOption({ label: "Contractor RAMS" });
    await d.locator('[name="jobId"]').selectOption({ index: 1 });
    await d.locator('[name="partner"]').selectOption({ index: 1 });
    for (const [name, value] of Object.entries({
      title: code,
      location: "Main stage",
      people: "Crew",
      hazard: "Scope",
      controls: "Checks",
      actions: "Review",
      responsible: "Stage manager",
      reviewDate: "2030-09-01",
    }))
      await d.locator("[name=" + name + "]").fill(value);
    await d.getByText("Submit for review").click();
    await expect(d).toHaveCount(0);
    await page.goto("/" + code + "/operations");
    await expect(page.getByText(/Safety holds ·/)).toBeVisible();
    await visit(partner, "/portal/safety");
    const row = page.getByRole("article").filter({ hasText: code });
    await row.locator("[name=notes]").fill("RAMS rehearsal");
    await row.locator("[name=reviewDate]").fill("2030-10-15");
    await row
      .locator("[type=file]")
      .setInputFiles({
        name: "stage.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 rehearsal"),
      });
    await row.getByText("Submit document for review").click();
    await expect(row).toContainText("Awaiting review");
    const href = await row.getByRole("link", { name: "stage.pdf" }).getAttribute("href");
    expect((await page.request.get(href!)).status()).toBe(200);
    await visit("sales@media10.test", "/my-work");
    expect((await page.request.get(href!)).status()).toBe(404);
    await visit("ops@media10.test", safety);
    await page.getByText("Review details and history").click();
    await page.locator("[name=comment]").fill("Evidence checked");
    await page.locator("[name=competent]").check();
    await page.getByText("Approve version").click();
    await expect(page.getByRole("article")).toContainText("Approved");
    await page.goto("/" + code + "/operations");
    await expect(page.getByText(/Safety holds ·/)).toHaveCount(0);
  } finally {
    await sql.unsafe("update external_grants set revoked_at=now() where edition_id=$1", [event.id]);
    await sql.unsafe("update editions set status='archived' where id=$1", [event.id]);
    await sql.end();
  }
});
