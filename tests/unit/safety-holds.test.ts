import { describe, it, expect } from "vitest";
import { holdReason, reminderDay, safetyState } from "@/lib/domain/safety";
describe("Operations safety gates", () => {
  const today = "2027-05-09";
  const contents = { reviewDate: "2027-05-14", jobId: "job", supplier: "A" };
  it("requires a current decision for the scheduled supplier and date", () => {
    for (const status of ["pending", "returned", "unknown"])
      expect(holdReason({ status, contents }, today, "A")).toBeTruthy();
    expect(holdReason({ status: "approved", contents }, today, "A")).toBeNull();
    expect(holdReason({ status: "approved", contents }, today, "B")).toBeTruthy();
    expect(holdReason({ status: "approved", contents }, "2027-05-14", "A")).toBeTruthy();
    expect(
      safetyState({ status: "pending", contents: { ...contents, requested: true } }, today),
    ).toBe("Awaiting file");
  });
  it("reminds on milestone days only", () => {
    for (const n of [30, 7, 1, 0, -7]) expect(reminderDay(n)).toBe(true);
    for (const n of [31, 29, 8, 2, -1]) expect(reminderDay(n)).toBe(false);
  });
});
