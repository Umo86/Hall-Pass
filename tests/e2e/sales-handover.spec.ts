import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signInAs } from "./helpers";

test("a combined booking reaches Marketing and Operations without duplicate revenue", async ({
  page,
  baseURL,
}) => {
  const sql = postgres(
    process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/hallpass",
    { max: 1 },
  );
  const suffix = String(Date.now()).slice(-8);
  const code = `HP${suffix}`;
  const url = `${baseURL}/${code}/sponsorship`;
  const visit = async (email: string, tab: string) => {
    await signInAs(page.context(), email + "@media10.test", baseURL!);
    await page.goto(`${url}?tab=${tab}`);
  };
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const stand = "N12";
  const company = `Northstar ${suffix}`;
  const [event] =
    await sql`insert into editions (event_id,venue_id,name,code,build_start,build_end,open_start,open_end,breakdown_end)
    select event_id, venue_id, ${"Exhibition " + suffix}, ${code},'2030-10-01','2030-10-04','2030-10-05','2030-10-07','2030-10-08'
    from editions where code='BIRM27' returning id`;
  try {
    await sql`insert into halls(edition_id,name) values(${event.id},'North Hall')`;
    const [pkg] =
      await sql`insert into sponsorship_packages(edition_id,name,price,places) values(${event.id},'Main Stage',12000,1) returning id`;
    await sql`insert into sponsorship_package_lines(package_id,description,sort_order) values(${pkg.id},'Website listing',0),(${pkg.id},'Stage fascia',1)`;
    await visit("ops", "stands");
    await main.getByText(/Sales settings · Stand sales off/).click();
    await main.getByLabel("Enable stand sales").check();
    await main.getByRole("button", { name: "Save settings" }).click();
    await main.getByRole("button", { name: "Add stand" }).click();
    await dialog.getByLabel("Stand number").fill(stand);
    await dialog.getByLabel("Area").fill("12");
    await dialog.getByLabel("List price").fill("6000");
    await dialog.getByRole("button", { name: "List stand" }).click();
    await expect(main.getByText(stand, { exact: true })).toBeVisible();
    await visit("sales", "packages");
    await main.getByRole("button", { name: "Sell", exact: true }).click();
    await dialog.getByLabel("Sponsor", { exact: true }).selectOption({ label: "+ New sponsor…" });
    await dialog.getByLabel("New sponsor's company name").fill(company);
    await dialog.getByLabel("Add stand").selectOption({ index: 1 });
    await expect(dialog.getByText("£18,000")).toBeVisible();
    await expect(dialog.getByText(/4 assignments/)).toBeVisible();
    await dialog.getByRole("button", { name: "Save sale" }).click();
    await expect(dialog).toHaveCount(0);
    await page.goto(`${baseURL}/${code}/dashboard`);
    await expect(main.getByLabel("Sales and delivery")).toContainText("£18,000");
    const notices = await sql.unsafe(
      "select link,count(*)::int as n from notifications where edition_id=$1 and kind='sale_handover' group by link",
      [event.id],
    );
    for (const team of ["marketing", "operations"])
      expect(notices.find((n) => n.link === "/" + code + "/" + team)?.n).toBe(2);
    await visit("marketing", "handovers");
    const list = main.getByRole("list", { name: "Sale handovers" });
    const website = list.getByRole("listitem").filter({ hasText: "Website listing" });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await website.getByRole("button", { name: "Accept work" }).click();
    await website.getByLabel("Evidence").fill("Publication 123");
    await website.getByRole("button", { name: "Mark delivered" }).click();
    await expect(website).toHaveCount(0);
    await visit("ops", "handovers");
    const fascia = list.getByRole("listitem").filter({ hasText: "Stage fascia" });
    await fascia.getByRole("button", { name: "Accept work" }).click();
    await expect(fascia.getByText("In progress")).toBeVisible();
    await page.goto(`${baseURL}/my-work?event=${code}`);
    await expect(main.getByRole("region", { name: "Sales handovers" })).toContainText(
      "Stage fascia",
    );
    await visit("viewer", "handovers");
    await expect(main.getByRole("button", { name: "Accept work" })).toHaveCount(0);
    await expect(main.getByText("Reassign", { exact: true })).toHaveCount(0);
  } finally {
    await sql`update editions set status='archived' where id=${event.id}`;
    await sql.end();
  }
});
