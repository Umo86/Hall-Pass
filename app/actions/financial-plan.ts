"use server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaffSession } from "@/lib/auth/actor";
import { db } from "@/lib/db/client";
import { editions, financialPlans as f } from "@/lib/db/schema";
import { ownEdition } from "@/lib/domain/signage";
import { editionIsReadOnly } from "@/lib/edition-lock";
import { financeData, planOptions } from "@/lib/queries/financial-plan";
import {
  targetsSchema,
  lineSchema,
  opportunitySchema,
  planRights,
  validLine,
  validDeal,
} from "@/lib/domain/financial-plan";
import { writeAudit } from "@/lib/audit";
import { fail, success } from "@/lib/actions/result";
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("targets"), value: targetsSchema }),
  z.object({ kind: z.literal("deal"), value: opportunitySchema }),
  z.object({ kind: z.literal("cost"), value: lineSchema }),
  z.object({ kind: z.literal("complete"), value: z.boolean() }),
]);
const schema = z.object({
  event: z.string().uuid(),
  version: z.number().int().nonnegative(),
  change,
});
export async function savePlan(input: unknown) {
  const session = await requireStaffSession();
  const parsed = schema.safeParse(input);
  if (!parsed.success) return fail("Check the required fields, amounts and dates.");
  const { event, version, change: c } = parsed.data,
    org = session.organisation.id;
  const rights = planRights(session.actor, event);
  if (
    !(c.kind === "targets"
      ? rights.editTargets
      : c.kind === "deal"
        ? rights.editSales
        : rights.editCosts)
  )
    return fail("You cannot edit this part of the plan.");
  const res = await db.transaction(async (tx) => {
    const ed = await ownEdition(tx, org, event, session.actor);
    if (!ed) return fail("Event unavailable.");
    const [lock] = await tx
      .select({ status: editions.status })
      .from(editions)
      .where(eq(editions.id, event))
      .for("update");
    if (!lock || editionIsReadOnly(lock.status)) return fail("This event is read-only.");
    const current = (await financeData([event], tx))(ed);
    if (current.version !== version) return fail("The plan changed. Refresh before saving.");
    const plan = { ...current.plan };
    let before: unknown = null;
    if (c.kind === "targets") {
      before = plan.targets;
      plan.targets = c.value;
    } else if (c.kind === "complete") {
      if (c.value && (current.figures.duplicates || current.base.unpricedOrders))
        return fail("Resolve duplicated or unpriced orders first.");
      before = plan.complete;
      plan.complete = c.value;
    } else {
      const { people, teams } = await planOptions(org, event, tx);
      if (c.kind === "deal") {
        const x = c.value;
        if (!people.some((p) => p.id === x.owner))
          return fail("Choose an active Sales colleague on this event.");
        if (!validDeal(x, plan, current.sales))
          return fail("Link a matching confirmed sale that has not already been used.");
        before = plan.deals.find((d) => d.id === x.id) ?? null;
        plan.deals = [x, ...plan.deals.filter((d) => d.id !== x.id)];
      } else {
        const x = c.value;
        if (!teams.some((t) => t.id === x.department)) return fail("Choose an active department.");
        if (!validLine(x, plan, current.orders))
          return fail(
            "Use a unique PO for each order and distinct invoice references for actual costs. Check the signage register too.",
          );
        before = plan.lines.find((l) => l.id === x.id) ?? null;
        plan.lines = [x, ...plan.lines.filter((l) => l.id !== x.id)];
        plan.complete = false;
      }
    }
    const values = { editionId: event, plan, version: version + 1, updatedAt: new Date() };
    await tx.insert(f).values(values).onConflictDoUpdate({ target: f.editionId, set: values });
    await writeAudit(tx, {
      organisationId: org,
      editionId: event,
      actorUserId: session.user.id,
      entityType: "edition",
      entityId: event,
      action: "update",
      before: { value: before },
      after: { value: c.value, version: version + 1 },
      summary: "Event finance · " + ed.code + " · " + c.kind,
    });
    return success(ed.code);
  });
  if (!res.ok) return res;
  revalidatePath("/management");
  revalidatePath("/" + res.data + "/finance");
  return success();
}
