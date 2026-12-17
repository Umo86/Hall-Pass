import { describe, it, expect } from "vitest";
import { sponsorScopes, benefitProgress, artworkAction } from "@/lib/domain/sponsor-portal";
import type { GrantInfo } from "@/lib/authz";
describe("sponsor report", () => {
  it("preserves live event and sponsor pairs only", () => {
    const now = new Date();
    const g: GrantInfo = {
      role: "sponsor",
      scopeType: "sponsor",
      scopeId: "a",
      editionId: "one",
      expiresAt: null,
      revokedAt: null,
    };
    expect(
      sponsorScopes(
        {
          kind: "external",
          organisationId: "o",
          userId: "u",
          grants: [
            g,
            g,
            { ...g, scopeId: "b", editionId: "two" },
            { ...g, scopeId: "c", revokedAt: now },
            { ...g, scopeId: "d", expiresAt: now },
            { ...g, scopeId: null },
            { ...g, scopeId: "e", role: "supplier" },
            { ...g, scopeId: "f", scopeType: "supplier" },
          ],
        },
        now,
      ),
    ).toEqual([
      { editionId: "one", sponsorId: "a" },
      { editionId: "two", sponsorId: "b" },
    ]);
  });
  const lines = [{ description: "Banner", quantity: 2 }];
  const task = { benefit: "2 × Banner", status: "delivered", due: "2027-04-02" };
  it("counts a shared benefit once and waits for both teams", () => {
    expect(
      benefitProgress(lines, [
        task,
        { ...task, status: "returned", due: "2027-04-08" },
        { ...task, benefit: "Internal check" },
      ]),
    ).toEqual([{ name: task.benefit, status: "In progress", due: "2027-04-08", done: false }]);
    expect(benefitProgress(lines, [task, task, { ...task, status: "cancelled" }])[0].done).toBe(
      true,
    );
  });
  it("never treats missing work as delivery", () =>
    expect(benefitProgress(lines, [{ ...task, status: "cancelled" }])[0].status).toBe(
      "Awaiting schedule",
    ));
  it("offers action only for outstanding uploads", () => {
    expect(artworkAction("changes_requested", true, false)).toBe("Update artwork");
    expect(artworkAction("awaiting_artwork", false, false)).toBe("Upload artwork");
    expect(artworkAction("draft", true, false)).toBe("View artwork");
    expect(artworkAction("installed", false, false)).toBe("View details");
    expect(artworkAction("draft", false, true)).toBe("View details");
  });
});
