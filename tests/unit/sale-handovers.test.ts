import { describe, expect, it } from "vitest";
import {
  dueBefore,
  standState,
  suggestRouting,
  packageWork,
  standardWork,
} from "@/lib/domain/handovers";

describe("sales delivery rules", () => {
  it("uses the saved rule rather than the suggested department and treats quantity as part of the brief", () => {
    const lines = suggestRouting([
      { description: "Stage banner", quantity: 3, route: "marketing", days: 0 },
    ]);
    expect(packageWork(lines, "2030-05-10")).toEqual([
      { benefit: "3 × Stage banner", team: "marketing", due: "2030-05-10" },
      { benefit: expect.stringContaining("Review onsite"), team: "ops", due: "2030-04-12" },
    ]);
  });
  it("keeps a team queue even for a package without itemised benefits", () => {
    expect(packageWork(suggestRouting([]), "2028-03-12").map((line) => line.team)).toEqual([
      "marketing",
      "ops",
    ]);
    expect(dueBefore("2028-03-01", 1)).toEqual("2028-02-29");
  });
  it("keeps an early supplier deadline on the brief", () => {
    expect(standardWork("item", "2030-05-12", "2030-02-20").map((r) => r.due)).toEqual([
      "2030-02-20",
      "2030-02-20",
    ]);
  });
  it("holds through the expiry date and keeps sold stands unavailable", () => {
    const hold = { soldAt: null, holdUntil: "2029-10-12" };
    expect(standState(hold, "2029-10-12")).toBe("On hold");
    expect(standState(hold, "2029-10-13")).toBe("Available");
    expect(standState({ ...hold, soldAt: new Date() }, "2029-10-13")).toBe("Sold");
  });
});

it("keeps the sold benefit with its team and asks the other team to check scope", () => {
  const work = packageWork(suggestRouting([{ description: "Website", quantity: 1 }]), "2030-05-10");
  expect(work.map((w) => w.team)).toEqual(["marketing", "ops"]);
  expect(work[1].benefit).toContain("Review onsite");
});
