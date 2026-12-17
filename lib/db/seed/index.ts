/**
 * Idempotent seed (brief section 12) — safe to run twice. Reference data is
 * upserted by natural key; items/exhibitors are created only when their ref
 * or stand number is absent.
 *
 *   pnpm db:seed
 *
 * Starter mode sets up a real organisation instead of the demo: just the
 * organisation, its first admin, the four departments, the signage sign-off
 * workflow, the standard sign types and supplier services. No series,
 * venues, events or items — the admin creates the first event in the app.
 *
 *   SEED_MODE=starter FIRST_ADMIN_EMAIL=you@company.com \
 *     ORG_NAME="Media10" BRAND_NAME="HallPass" pnpm db:seed
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import "dotenv/config";
import { brandName, organisationBrand } from "@/lib/config";
import * as s from "../schema";
import { migrationDatabaseMissingReason, migrationDatabaseUrl } from "../urls";
import {
  applyDecision,
  createRun,
  defaultSignageSteps,
  defaultStandSteps,
  invalidateOnNewVersion,
  type EngineSettings,
  type EntityCtx,
  type StepDef,
} from "@/lib/workflow";
import { loadRun, persistRun } from "@/lib/workflow/persist";
import { ensureSignageWorkflow, syncDepartmentSteps } from "@/lib/domain/departments";
import { formatSignageRef, formatStandDesignRef, formatStandRef, STAND_SEQ_BASE } from "@/lib/refs";
import { ensureStandDesignWorkflow } from "@/lib/domain/stand-designs";
import { savePackageTx, sellPackageTx } from "@/lib/sponsorship/packages";

// The direct connection, as migrations use (lib/db/urls.ts).
const url = migrationDatabaseUrl(process.env)?.url;
if (!url) throw new Error(migrationDatabaseMissingReason(process.env));
const client = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
const db = drizzle(client, { schema: s });

const NOW = new Date();
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// Deterministic ids for users so re-runs are stable.
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const engineSettings: EngineSettings = { costThresholdForDirector: 5000 };

/** What suppliers can do (admins can add more under Settings). */
const SERVICE_NAMES = [
  "Signage print",
  "Digital screens & AV",
  "Rigging",
  "Installation",
  "Staffing",
  "Furniture",
  "Structural engineering",
  "Floor Manager",
  "Security",
];

/** The standard sign and sponsorship item types. */
const ITEM_TYPE_DEFS: Array<{
  name: string;
  code: string;
  defaultFixingMethod: typeof s.signageItems.$inferSelect.fixingMethod;
  requiresVenueApprovalDefault: boolean;
  kind?: "signage" | "sponsorship_item";
}> = [
  {
    name: "Hanging banner",
    code: "hanging_banner",
    defaultFixingMethod: "rigged",
    requiresVenueApprovalDefault: true,
  },
  {
    name: "Foamex board",
    code: "foamex_board",
    defaultFixingMethod: "wall_mounted",
    requiresVenueApprovalDefault: false,
  },
  {
    name: "Fabric graphic",
    code: "fabric_graphic",
    defaultFixingMethod: "shell_mounted",
    requiresVenueApprovalDefault: false,
  },
  {
    name: "Floor vinyl",
    code: "floor_vinyl",
    defaultFixingMethod: "floor",
    requiresVenueApprovalDefault: false,
  },
  {
    name: "Aisle sign",
    code: "aisle_sign",
    defaultFixingMethod: "rigged",
    requiresVenueApprovalDefault: true,
  },
  {
    name: "Entrance feature",
    code: "entrance_feature",
    defaultFixingMethod: "freestanding",
    requiresVenueApprovalDefault: true,
  },
  {
    name: "Registration",
    code: "registration",
    defaultFixingMethod: "freestanding",
    requiresVenueApprovalDefault: false,
  },
  {
    name: "Seminar theatre",
    code: "seminar_theatre",
    defaultFixingMethod: "freestanding",
    requiresVenueApprovalDefault: false,
  },
  {
    name: "Feature area",
    code: "feature_area",
    defaultFixingMethod: "freestanding",
    requiresVenueApprovalDefault: false,
  },
  {
    name: "External",
    code: "external",
    defaultFixingMethod: "freestanding",
    requiresVenueApprovalDefault: true,
  },
  {
    name: "Digital screen",
    code: "digital_screen",
    defaultFixingMethod: "digital",
    requiresVenueApprovalDefault: false,
  },
  // Sponsorship deliverables sold by the sales team (separate register).
  {
    name: "Branded lanyards",
    code: "lanyard",
    defaultFixingMethod: null,
    requiresVenueApprovalDefault: false,
    kind: "sponsorship_item",
  },
  {
    name: "Show bags",
    code: "show_bag",
    defaultFixingMethod: null,
    requiresVenueApprovalDefault: false,
    kind: "sponsorship_item",
  },
  {
    name: "Registration branding",
    code: "reg_branding",
    defaultFixingMethod: null,
    requiresVenueApprovalDefault: false,
    kind: "sponsorship_item",
  },
  // Catch-alls so staff can add something new without a code change.
  {
    name: "Other signage",
    code: "other_signage",
    defaultFixingMethod: null,
    requiresVenueApprovalDefault: false,
  },
  {
    name: "Other sponsorship item",
    code: "other_sponsorship",
    defaultFixingMethod: null,
    requiresVenueApprovalDefault: false,
    kind: "sponsorship_item",
  },
];
const formatFor = (it: { code: string; kind?: string }) =>
  (it.kind ?? "signage") !== "signage"
    ? null
    : it.code === "digital_screen"
      ? ("digital" as const)
      : ("print" as const);

async function main() {
  // ---------------------------------------------------------------- tenancy
  const [org] = await db
    .insert(s.organisations)
    .values({
      name: "Media10",
      slug: "media10",
      brandName,
      settings: {
        escalate_after_days: 2,
        install_photo_required: true,
        cost_threshold_for_director: 5000,
        currency: "GBP",
      },
    })
    .onConflictDoUpdate({ target: s.organisations.slug, set: { name: "Media10" } })
    .returning();

  const staffUsers = [
    { id: uid(1), email: "admin@media10.test", fullName: "Alex Admin", role: "admin" as const },
    { id: uid(2), email: "ops@media10.test", fullName: "Olivia Ops", role: "ops" as const },
    {
      id: uid(3),
      email: "marketing@media10.test",
      fullName: "Marcus Marketing",
      role: "marketing" as const,
    },
    { id: uid(4), email: "sales@media10.test", fullName: "Sara Sales", role: "sales" as const },
    {
      id: uid(5),
      email: "director@media10.test",
      fullName: "Dana Director",
      role: "event_director" as const,
    },
    { id: uid(6), email: "viewer@media10.test", fullName: "Vic Viewer", role: "viewer" as const },
  ];
  for (const u of staffUsers) {
    await db
      .insert(s.users)
      .values({ id: u.id, email: u.email, fullName: u.fullName, emailVerified: true })
      .onConflictDoUpdate({ target: s.users.email, set: { fullName: u.fullName } });
    await db
      .insert(s.memberships)
      .values({ userId: u.id, organisationId: org.id, role: u.role })
      .onConflictDoNothing();
  }
  const byRole = Object.fromEntries(staffUsers.map((u) => [u.role, u.id]));

  // ---------------------------------------------------------- event & venues
  const [event] = await db
    .insert(s.events)
    .values({ organisationId: org.id, name: "UK Construction Week", code: "UKCW" })
    .onConflictDoUpdate({
      target: [s.events.organisationId, s.events.code],
      set: { name: "UK Construction Week" },
    })
    .returning();

  const venueRows = [
    { name: "NEC Birmingham", code: "NEC", requiresStandApproval: true },
    { name: "ExCeL London", code: "EXCEL", requiresStandApproval: true },
  ];
  const venues: Record<string, typeof s.venues.$inferSelect> = {};
  for (const v of venueRows) {
    const [row] = await db
      .insert(s.venues)
      .values({ organisationId: org.id, ...v })
      .onConflictDoUpdate({
        target: [s.venues.organisationId, s.venues.code],
        set: { name: v.name },
      })
      .returning();
    venues[v.code] = row;
  }

  // Venue rules — prefixed EXAMPLE: real rules must come from venue docs.
  const rules: Array<{
    category: (typeof s.venueRuleCategory)[number];
    title: string;
    ruleText: string;
    appliesTo: "signage" | "stand" | "both";
    isChecklistItem: boolean;
  }> = [
    {
      category: "height",
      title: "EXAMPLE: Maximum stand height 4000 mm",
      ruleText: "Stands above 4000 mm require complex-structure approval.",
      appliesTo: "stand",
      isChecklistItem: true,
    },
    {
      category: "rigging",
      title: "EXAMPLE: Rigged items via venue rigging team",
      ruleText: "Any rigged or suspended item goes through the venue's rigging team.",
      appliesTo: "both",
      isChecklistItem: true,
    },
    {
      category: "walls",
      title: "EXAMPLE: Walls over 2500 mm finished on reverse",
      ruleText:
        "Walls over 2500 mm facing a neighbouring stand must be finished on the reverse side.",
      appliesTo: "stand",
      isChecklistItem: true,
    },
    {
      category: "gangways",
      title: "EXAMPLE: No encroachment into gangways",
      ruleText: "No part of a stand or sign may encroach into gangways.",
      appliesTo: "both",
      isChecklistItem: true,
    },
    {
      category: "fire",
      title: "EXAMPLE: Fire-retardancy certification",
      ruleText: "All materials need fire-retardancy certification.",
      appliesTo: "both",
      isChecklistItem: true,
    },
    {
      category: "structure",
      title: "EXAMPLE: Double-deck stands need engineer sign-off",
      ruleText: "Double-deck stands need structural calculations and engineer sign-off.",
      appliesTo: "stand",
      isChecklistItem: true,
    },
    {
      category: "structure",
      title: "EXAMPLE: Platforms over 600 mm need handrails",
      ruleText: "Platforms over 600 mm need handrails and structural calculations.",
      appliesTo: "stand",
      isChecklistItem: true,
    },
  ];
  for (const [i, r] of rules.entries()) {
    const exists = await db.query.venueRules.findFirst({
      where: and(eq(s.venueRules.venueId, venues.NEC.id), eq(s.venueRules.title, r.title)),
    });
    if (!exists) {
      await db.insert(s.venueRules).values({ venueId: venues.NEC.id, sortOrder: i, ...r });
    }
  }

  // ------------------------------------------------------------------ edition
  const complexTriggers = [
    { key: "double_deck", label: "Double deck" },
    { key: "over_4000mm", label: "Over 4000 mm high" },
    { key: "platform_over_600mm", label: "Platform or stage over 600 mm" },
    { key: "ramped_raised_floor", label: "Ramped raised floor" },
    { key: "rigging", label: "Rigging or suspended items" },
    { key: "ceiling_or_roof", label: "Ceiling or roof" },
    { key: "tiered_seating", label: "Tiered seating" },
  ];

  let edition = await db.query.editions.findFirst({ where: eq(s.editions.code, "BIRM27") });
  if (!edition) {
    [edition] = await db
      .insert(s.editions)
      .values({
        eventId: event.id,
        venueId: venues.NEC.id,
        name: "UKCW Birmingham 2027",
        code: "BIRM27",
        buildStart: "2027-10-01",
        buildEnd: "2027-10-04",
        openStart: "2027-10-05",
        openEnd: "2027-10-07",
        breakdownEnd: "2027-10-08",
        status: "planning",
        signageBudget: "85000",
        complexStructureTriggers: complexTriggers,
      })
      .returning();
  }

  const deadlineDefs = [
    { key: "stand_design_due" as const, label: "Stand designs due", daysBeforeBuildStart: 42 },
    { key: "insurance_due" as const, label: "Insurance documents due", daysBeforeBuildStart: 28 },
    {
      key: "venue_rigging_submission" as const,
      label: "Venue rigging submission",
      daysBeforeBuildStart: 28,
    },
    { key: "artwork_due" as const, label: "Artwork due", daysBeforeBuildStart: 21 },
    { key: "print_deadline" as const, label: "Print deadline", daysBeforeBuildStart: 14 },
    { key: "delivery" as const, label: "Delivery to venue", daysBeforeBuildStart: 3 },
  ];
  for (const dl of deadlineDefs) {
    await db
      .insert(s.editionDeadlines)
      .values({ editionId: edition.id, ...dl })
      .onConflictDoUpdate({
        target: [s.editionDeadlines.editionId, s.editionDeadlines.key],
        set: { daysBeforeBuildStart: dl.daysBeforeBuildStart, label: dl.label },
      });
  }

  // --------------------------------------------------------------- floorplans
  const hallRows: Record<string, typeof s.halls.$inferSelect> = {};
  for (const [i, name] of ["Hall 1", "Hall 2"].entries()) {
    let hall = await db.query.halls.findFirst({
      where: and(eq(s.halls.editionId, edition.id), eq(s.halls.name, name)),
    });
    if (!hall) {
      [hall] = await db
        .insert(s.halls)
        .values({ editionId: edition.id, name, sortOrder: i })
        .returning();
    }
    hallRows[name] = hall;
  }
  const locationDefs = [
    ["Hall 1", "Main entrance", "North", 0.1, 0.05],
    ["Hall 1", "Registration", "North", 0.2, 0.1],
    ["Hall 1", "Central aisle A", "Centre", 0.5, 0.5],
    ["Hall 1", "Seminar theatre 1", "East", 0.8, 0.3],
    ["Hall 1", "Catering court", "South", 0.4, 0.85],
    ["Hall 1", "Feature area", "Centre", 0.55, 0.4],
    ["Hall 2", "Hall 2 entrance", "West", 0.05, 0.5],
    ["Hall 2", "Central aisle B", "Centre", 0.5, 0.45],
    ["Hall 2", "Seminar theatre 2", "East", 0.85, 0.6],
    ["Hall 2", "Networking lounge", "South", 0.3, 0.8],
    ["Hall 2", "External approach", "Outside", 0.5, 0.02],
    ["Hall 2", "Link corridor", "North", 0.5, 0.95],
  ] as const;
  const locationRows: (typeof s.locations.$inferSelect)[] = [];
  for (const [hallName, name, zone, x, y] of locationDefs) {
    let loc = await db.query.locations.findFirst({
      where: and(eq(s.locations.hallId, hallRows[hallName].id), eq(s.locations.name, name)),
    });
    if (!loc) {
      [loc] = await db
        .insert(s.locations)
        .values({ hallId: hallRows[hallName].id, name, zone, xPct: String(x), yPct: String(y) })
        .returning();
    }
    locationRows.push(loc);
  }

  // ------------------------------------------------------------- third parties
  const supplierDefs = [
    { name: "Big Print Co", kind: "print" as const, email: "print@bigprint.test" },
    { name: "Rig Right", kind: "rigging" as const, email: "hello@rigright.test" },
    { name: "Screen Hire Ltd", kind: "av" as const, email: "hire@screenhire.test" },
  ];
  const supplierRows: Record<string, typeof s.suppliers.$inferSelect> = {};
  for (const sup of supplierDefs) {
    let row = await db.query.suppliers.findFirst({
      where: and(eq(s.suppliers.organisationId, org.id), eq(s.suppliers.name, sup.name)),
    });
    if (!row) {
      [row] = await db
        .insert(s.suppliers)
        .values({ organisationId: org.id, ...sup })
        .returning();
    }
    supplierRows[sup.name] = row;
  }

  // What each supplier does (admins can add more under Settings).
  const serviceRows: Record<string, typeof s.supplierServices.$inferSelect> = {};
  for (const [i, name] of SERVICE_NAMES.entries()) {
    const [row] = await db
      .insert(s.supplierServices)
      .values({ organisationId: org.id, name, sortOrder: i + 1 })
      .onConflictDoUpdate({
        target: [s.supplierServices.organisationId, s.supplierServices.name],
        set: { sortOrder: i + 1 },
      })
      .returning();
    serviceRows[name] = row;
  }
  const supplierServiceDefs: Record<string, string[]> = {
    "Big Print Co": ["Signage print", "Installation"],
    "Rig Right": ["Rigging", "Installation", "Staffing"],
    "Screen Hire Ltd": ["Digital screens & AV", "Staffing"],
  };
  for (const [supplier, services] of Object.entries(supplierServiceDefs)) {
    for (const service of services) {
      await db
        .insert(s.supplierServiceLinks)
        .values({ supplierId: supplierRows[supplier].id, serviceId: serviceRows[service].id })
        .onConflictDoNothing();
    }
  }

  const contractorDefs = [
    { name: "Stand Builders Ltd", email: "team@standbuilders.test", insuranceExpiry: "2028-06-30" },
    // Insurance expiring before the build so the expiry flag shows.
    { name: "Custom Stands Co", email: "info@customstands.test", insuranceExpiry: "2027-09-15" },
  ];
  const contractorRows: Record<string, typeof s.contractors.$inferSelect> = {};
  for (const c of contractorDefs) {
    let row = await db.query.contractors.findFirst({
      where: and(eq(s.contractors.organisationId, org.id), eq(s.contractors.name, c.name)),
    });
    if (!row) {
      [row] = await db
        .insert(s.contractors)
        .values({ organisationId: org.id, ...c })
        .returning();
    }
    contractorRows[c.name] = row;
  }

  const sponsorDefs = [
    {
      companyName: "BuildCo",
      contactEmail: "sponsor@buildco.test",
      packageName: "Headline sponsor",
      entitlements: [
        { description: "Logo on 6 hanging banners", quantity: 6 },
        { description: "Entrance feature branding", quantity: 1 },
      ],
    },
    {
      companyName: "ToolMart",
      contactEmail: "brand@toolmart.test",
      packageName: "Seminar theatre sponsor",
      entitlements: [{ description: "Seminar theatre branding", quantity: 1 }],
    },
  ];
  const sponsorRows: Record<string, typeof s.sponsors.$inferSelect> = {};
  const entitlementRows: Record<string, typeof s.sponsorEntitlements.$inferSelect> = {};
  for (const sp of sponsorDefs) {
    let row = await db.query.sponsors.findFirst({
      where: and(eq(s.sponsors.editionId, edition.id), eq(s.sponsors.companyName, sp.companyName)),
    });
    if (!row) {
      [row] = await db
        .insert(s.sponsors)
        .values({
          editionId: edition.id,
          companyName: sp.companyName,
          contactEmail: sp.contactEmail,
        })
        .returning();
    }
    sponsorRows[sp.companyName] = row;
    for (const ent of sp.entitlements) {
      let e = await db.query.sponsorEntitlements.findFirst({
        where: and(
          eq(s.sponsorEntitlements.sponsorId, row.id),
          eq(s.sponsorEntitlements.description, ent.description),
        ),
      });
      if (!e) {
        [e] = await db
          .insert(s.sponsorEntitlements)
          .values({ sponsorId: row.id, ...ent })
          .returning();
      }
      entitlementRows[ent.description] = e;
    }
  }

  // ------------------------------------------------------- sponsorship packages
  // The catalogue and two sales, through the same helpers the actions use.
  // Idempotent: a package is created when missing (or filled in when it is
  // the empty one migration 0013 made from a sponsor's package name); a
  // sponsor is sold one only while they have none (or given its agreed
  // price when the backfill linked them without one); matching hand-added
  // lines are tagged with the package only while untagged.
  const packageDefs = [
    {
      name: "Headline sponsor",
      price: 25000,
      places: 1,
      description: "Top billing across the venue",
      lines: [
        { description: "Logo on 6 hanging banners", quantity: 6 },
        { description: "Entrance feature branding", quantity: 1 },
      ],
      sale: { sponsor: "BuildCo", price: 22500, note: "Early-booking discount" },
    },
    {
      name: "Seminar theatre sponsor",
      price: 8000,
      places: 2,
      description: "Branding in the seminar theatre",
      lines: [{ description: "Seminar theatre branding", quantity: 1 }],
      sale: { sponsor: "ToolMart", price: 8000, note: null },
    },
    {
      name: "Feature area sponsor",
      price: 12000,
      places: 3,
      description: "Branding around the feature area",
      lines: [
        { description: "Feature area banners", quantity: 2 },
        { description: "Logo in the event guide", quantity: 1 },
      ],
      sale: null,
    },
  ];
  const seedWho = { organisationId: org.id, actorUserId: null, currency: "GBP" };
  const soldDaysAgo = new Date(NOW.getTime() - 10 * 86_400_000);
  for (const def of packageDefs) {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(s.sponsorshipPackages)
        .where(
          and(
            eq(s.sponsorshipPackages.editionId, edition.id),
            sql`lower(${s.sponsorshipPackages.name}) = lower(${def.name})`,
          ),
        );
      const lineCount = existing
        ? (
            await tx
              .select({ id: s.sponsorshipPackageLines.id })
              .from(s.sponsorshipPackageLines)
              .where(eq(s.sponsorshipPackageLines.packageId, existing.id))
          ).length
        : 0;
      let packageId = existing?.id;
      if (!existing || (existing.price === null && lineCount === 0)) {
        const saved = await savePackageTx(tx, seedWho, edition, {
          id: existing?.id,
          name: def.name,
          price: def.price,
          places: def.places,
          description: def.description,
          lines: def.lines,
          applyPriceToUnpriced: false,
        });
        packageId = saved.id;
      }
      if (!def.sale || !packageId) return;
      const sponsor = sponsorRows[def.sale.sponsor];
      const [current] = await tx.select().from(s.sponsors).where(eq(s.sponsors.id, sponsor.id));
      if (current.packageId === null) {
        await sellPackageTx(tx, seedWho, {
          editionId: edition.id,
          packageId,
          sponsorId: sponsor.id,
          newSponsorName: null,
          agreedPrice: def.sale.price,
          priceNote: def.sale.note,
          soldAt: soldDaysAgo,
        });
      } else if (current.packageId === packageId && current.packagePrice === null) {
        await tx
          .update(s.sponsors)
          .set({
            packagePrice: def.sale.price.toFixed(2),
            packagePriceNote: def.sale.price === def.price ? null : def.sale.note,
            packageSoldAt: soldDaysAgo,
          })
          .where(eq(s.sponsors.id, sponsor.id));
      }
      // Their own lines that match the package's came with it.
      for (const line of def.lines) {
        await tx
          .update(s.sponsorEntitlements)
          .set({ fromPackageId: packageId })
          .where(
            and(
              eq(s.sponsorEntitlements.sponsorId, sponsor.id),
              eq(s.sponsorEntitlements.description, line.description),
              isNull(s.sponsorEntitlements.fromPackageId),
            ),
          );
      }
    });
  }

  // ------------------------------------------------------------------ workflows
  async function ensureWorkflow(name: string, appliesTo: "signage" | "stand", steps: StepDef[]) {
    let wf = await db.query.workflows.findFirst({
      where: and(eq(s.workflows.organisationId, org.id), eq(s.workflows.name, name)),
    });
    if (!wf) {
      [wf] = await db
        .insert(s.workflows)
        .values({ organisationId: org.id, name, appliesTo, isDefault: true })
        .returning();
      for (const step of steps) {
        await db.insert(s.workflowSteps).values({
          workflowId: wf.id,
          sortOrder: step.sortOrder,
          parallelGroup: step.parallelGroup,
          name: step.name,
          kind: step.kind,
          approverType: step.approverType,
          approverRole: step.approverRole,
          approverUserId: null,
          conditions: step.conditions,
          slaDays: step.slaDays,
          invalidateOnNewVersion: step.invalidateOnNewVersion,
          restartFromHereOnChanges: step.restartFromHereOnChanges,
          defaultFor: step.defaultFor ?? [],
        });
      }
    }
    const stepRows = await db
      .select()
      .from(s.workflowSteps)
      .where(eq(s.workflowSteps.workflowId, wf.id))
      .orderBy(s.workflowSteps.sortOrder);
    const defs: StepDef[] = stepRows.map((r) => ({
      id: r.id,
      sortOrder: r.sortOrder,
      parallelGroup: r.parallelGroup,
      name: r.name,
      kind: r.kind,
      approverType: r.approverType,
      approverRole: r.approverRole,
      approverUserId: r.approverUserId,
      conditions: r.conditions as StepDef["conditions"],
      slaDays: r.slaDays,
      invalidateOnNewVersion: r.invalidateOnNewVersion,
      restartFromHereOnChanges: r.restartFromHereOnChanges,
      defaultFor: (r.defaultFor ?? []) as StepDef["defaultFor"],
      departmentId: r.departmentId,
    }));
    return { workflow: wf, steps: defs };
  }

  const signageWfInitial = await ensureWorkflow("Signage default", "signage", defaultSignageSteps);
  // Demo of a default named person: Senior management sign-off goes to Dana
  // herself rather than everyone in senior management (only flipped once).
  await db
    .update(s.workflowSteps)
    .set({
      approverType: "user",
      approverUserId: byRole.event_director,
      approverRole: "event_director",
    })
    .where(
      and(
        eq(s.workflowSteps.workflowId, signageWfInitial.workflow.id),
        eq(s.workflowSteps.name, "Senior management sign-off"),
        eq(s.workflowSteps.approverType, "role"),
      ),
    );
  // Sign-off departments and their approvers (Users → Departments).
  const deptDefs = [
    { name: "Operations", role: "ops", jobTitle: "Operations Manager", signsLast: false },
    { name: "Marketing", role: "marketing", jobTitle: "Marketing Manager", signsLast: false },
    { name: "Sales", role: "sales", jobTitle: "Sponsorship Sales Manager", signsLast: false },
    {
      name: "Senior management",
      role: "event_director",
      jobTitle: "Event Director",
      signsLast: true,
    },
  ] as const;
  for (const [i, d] of deptDefs.entries()) {
    const step = signageWfInitial.steps.find((st) => st.name === `${d.name} sign-off`);
    await db
      .insert(s.departments)
      .values({
        organisationId: org.id,
        name: d.name,
        sortOrder: i + 1,
        signsLast: d.signsLast,
        defaultFor: step?.defaultFor ?? ["organiser", "sponsor"],
      })
      .onConflictDoNothing();
    const dept = await db.query.departments.findFirst({
      where: and(eq(s.departments.organisationId, org.id), eq(s.departments.name, d.name)),
    });
    const person = staffUsers.find((u) => u.role === d.role)!;
    await db
      .insert(s.approvers)
      .values({
        organisationId: org.id,
        departmentId: dept!.id,
        fullName: person.fullName,
        jobTitle: d.jobTitle,
        email: person.email,
        userId: person.id,
        // Demo of a main approver: Senior management goes to Dana herself.
        isMain: d.role === "event_director",
      })
      .onConflictDoNothing();
    // They belong to the department they sign off for, as migration 0011
    // placed existing approvers; someone already given a department keeps it.
    await db
      .update(s.memberships)
      .set({ departmentId: dept!.id })
      .where(
        and(
          eq(s.memberships.userId, person.id),
          eq(s.memberships.organisationId, org.id),
          isNull(s.memberships.departmentId),
        ),
      );
    await db
      .update(s.workflowSteps)
      .set({ departmentId: dept!.id })
      .where(
        and(
          eq(s.workflowSteps.workflowId, signageWfInitial.workflow.id),
          eq(s.workflowSteps.name, `${d.name} sign-off`),
        ),
      );
  }
  await seedAdditionalTeams(org.id);
  await syncDepartmentSteps(db, org.id);
  const signageWf = await ensureWorkflow("Signage default", "signage", defaultSignageSteps);
  const standWf = await ensureWorkflow("Stand default", "stand", defaultStandSteps);

  // ------------------------------------------------------------------ item types
  const itemTypeRows: Record<string, typeof s.itemTypes.$inferSelect> = {};
  for (const [i, it] of ITEM_TYPE_DEFS.entries()) {
    const [row] = await db
      .insert(s.itemTypes)
      .values({
        organisationId: org.id,
        sortOrder: i,
        defaultWorkflowId: signageWf.workflow.id,
        format: formatFor(it),
        ...it,
      })
      .onConflictDoUpdate({
        target: [s.itemTypes.organisationId, s.itemTypes.code],
        set: { name: it.name, kind: it.kind ?? "signage", format: formatFor(it) },
      })
      .returning();
    itemTypeRows[it.code] = row;
  }

  // -------------------------------------------------------------- external users
  const externalDefs = [
    {
      id: uid(11),
      email: "venue@nec.test",
      fullName: "Nina at NEC",
      role: "venue" as const,
      scopeType: "venue" as const,
      scopeId: venues.NEC.id,
    },
    {
      id: uid(12),
      email: "engineer@calcs.test",
      fullName: "Ed Engineer",
      role: "structural_engineer" as const,
      scopeType: null,
      scopeId: null,
    },
    {
      id: uid(13),
      email: "hs@safety.test",
      fullName: "Harri Safety",
      role: "hs" as const,
      scopeType: null,
      scopeId: null,
    },
    {
      id: uid(14),
      email: "print@bigprint.test",
      fullName: "Petra at Big Print",
      role: "supplier" as const,
      scopeType: "supplier" as const,
      scopeId: supplierRows["Big Print Co"].id,
    },
    {
      id: uid(16),
      email: "sponsor@buildco.test",
      fullName: "Ben at BuildCo",
      role: "sponsor" as const,
      scopeType: "sponsor" as const,
      scopeId: sponsorRows.BuildCo.id,
    },
  ];
  for (const e of externalDefs) {
    await db
      .insert(s.users)
      .values({
        id: e.id,
        email: e.email,
        fullName: e.fullName,
        isExternal: true,
        emailVerified: true,
      })
      .onConflictDoUpdate({ target: s.users.email, set: { fullName: e.fullName } });
    const existing = await db.query.externalGrants.findFirst({
      where: and(
        eq(s.externalGrants.invitedEmail, e.email),
        eq(s.externalGrants.editionId, edition.id),
      ),
    });
    if (!existing) {
      await db.insert(s.externalGrants).values({
        userId: e.id,
        invitedEmail: e.email,
        organisationId: org.id,
        editionId: edition.id,
        role: e.role,
        scopeType: e.scopeType,
        scopeId: e.scopeId,
        invitedBy: byRole.admin,
        inviteTokenHash: sha(`seed-${e.email}`),
        acceptedAt: NOW,
      });
    }
  }

  // ------------------------------------------------------------------ exhibitors
  const exhibitorDefs = [
    {
      companyName: "Exhibitor Co",
      standNumber: "A10",
      standType: "space_only",
      contractor: "Stand Builders Ltd",
      email: "stand@exhibitorco.test",
    },
    {
      companyName: "SteelFrame Systems",
      standNumber: "A20",
      standType: "space_only",
      contractor: "Custom Stands Co",
      email: "expo@steelframe.test",
    },
    {
      companyName: "BrickWorks UK",
      standNumber: "A30",
      standType: "space_only",
      contractor: "Stand Builders Ltd",
      email: "events@brickworks.test",
    },
    {
      companyName: "Timber Trade Ltd",
      standNumber: "B10",
      standType: "space_only",
      contractor: "Custom Stands Co",
      email: "shows@timbertrade.test",
    },
    {
      companyName: "GlassTech",
      standNumber: "B20",
      standType: "space_only",
      contractor: "Stand Builders Ltd",
      email: "marketing@glasstech.test",
    },
    {
      companyName: "Insulate Pro",
      standNumber: "B30",
      standType: "space_only",
      contractor: "Custom Stands Co",
      email: "expo@insulatepro.test",
    },
    {
      companyName: "RoofRight",
      standNumber: "C10",
      standType: "space_only",
      contractor: "Stand Builders Ltd",
      email: "events@roofright.test",
    },
    {
      companyName: "PlantHire Direct",
      standNumber: "C20",
      standType: "space_only",
      contractor: "Custom Stands Co",
      email: "shows@planthire.test",
    },
    {
      companyName: "SafetyFirst PPE",
      standNumber: "D10",
      standType: "shell",
      contractor: null,
      email: "expo@safetyfirst.test",
    },
    {
      companyName: "ToolMart Retail",
      standNumber: "D20",
      standType: "shell",
      contractor: null,
      email: "events@toolmart.test",
    },
    {
      companyName: "EcoBuild Materials",
      standNumber: "D30",
      standType: "shell",
      contractor: null,
      email: "expo@ecobuild.test",
    },
    {
      companyName: "SiteWise Software",
      standNumber: "D40",
      standType: "shell",
      contractor: null,
      email: "hello@sitewise.test",
    },
  ] as const;
  const exhibitorRows: (typeof s.exhibitors.$inferSelect)[] = [];
  for (const [i, ex] of exhibitorDefs.entries()) {
    let row = await db.query.exhibitors.findFirst({
      where: and(
        eq(s.exhibitors.editionId, edition.id),
        eq(s.exhibitors.standNumber, ex.standNumber),
      ),
    });
    if (!row) {
      [row] = await db
        .insert(s.exhibitors)
        .values({
          editionId: edition.id,
          companyName: ex.companyName,
          standNumber: ex.standNumber,
          hallId: i < 6 ? hallRows["Hall 1"].id : hallRows["Hall 2"].id,
          standSizeSqm: String(24 + i * 6),
          standType: ex.standType,
          contactName: ex.companyName + " events team",
          contactEmail: ex.email,
          contractorId: ex.contractor ? contractorRows[ex.contractor].id : null,
        })
        .returning();
    }
    exhibitorRows.push(row);
  }
  // Exhibitor grant for the seeded external exhibitor user.
  await db
    .insert(s.users)
    .values({
      id: uid(15),
      email: "stand@exhibitorco.test",
      fullName: "Erin at Exhibitor Co",
      isExternal: true,
      emailVerified: true,
    })
    .onConflictDoNothing();
  const exhibitorGrant = await db.query.externalGrants.findFirst({
    where: and(
      eq(s.externalGrants.invitedEmail, "stand@exhibitorco.test"),
      eq(s.externalGrants.editionId, edition.id),
    ),
  });
  if (!exhibitorGrant) {
    await db.insert(s.externalGrants).values({
      userId: uid(15),
      invitedEmail: "stand@exhibitorco.test",
      organisationId: org.id,
      editionId: edition.id,
      role: "exhibitor",
      scopeType: "exhibitor",
      scopeId: exhibitorRows[0].id,
      invitedBy: byRole.admin,
      inviteTokenHash: sha("seed-stand@exhibitorco.test"),
      acceptedAt: NOW,
    });
  }

  // ------------------------------------------------------------- signage items
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

  type ItemPlan = {
    seq: number;
    name: string;
    type: keyof typeof itemTypeRows;
    kind?: "sponsorship_item";
    hall?: "Hall 1" | "Hall 2";
    locIdx?: number;
    status: typeof s.signageItems.$inferSelect.status;
    owner: "ops" | "marketing";
    sponsor?: "BuildCo" | "ToolMart";
    entitlement?: string;
    supplier?: string;
    cost?: number;
    /** Sponsorship: what the sponsor paid. */
    sale?: number;
    /** Sponsorship: days from today to the order-by date. */
    orderInDays?: number;
    quantity?: number;
    requiresDirector?: boolean;
    /** How far to advance the run: list of [stepName, decision] */
    advance?: Array<
      [string, "approve" | "approve_with_conditions" | "confirm" | "request_changes" | "reject"]
    >;
    versions?: number;
    overdue?: boolean;
    superseded?: boolean;
    onHoldFrom?: typeof s.signageItems.$inferSelect.status;
  };

  const P = (p: ItemPlan) => p;
  const plans: ItemPlan[] = [
    P({
      seq: 1,
      name: "Main entrance arch banner",
      type: "entrance_feature",
      hall: "Hall 1",
      locIdx: 0,
      status: "in_review",
      owner: "marketing",
      sponsor: "BuildCo",
      entitlement: "Entrance feature branding",
      supplier: "Big Print Co",
      cost: 12000,
      versions: 1,
      advance: [],
    }),
    P({
      seq: 2,
      name: "Registration desk fascia",
      type: "registration",
      hall: "Hall 1",
      locIdx: 1,
      status: "in_review",
      owner: "marketing",
      supplier: "Big Print Co",
      cost: 1800,
      versions: 1,
      advance: [["Marketing sign-off", "approve"]],
    }),
    P({
      seq: 3,
      name: "Aisle A hanging banner",
      type: "hanging_banner",
      hall: "Hall 1",
      locIdx: 2,
      status: "in_review",
      owner: "ops",
      sponsor: "BuildCo",
      entitlement: "Logo on 6 hanging banners",
      supplier: "Big Print Co",
      cost: 2400,
      versions: 2,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Sales sign-off", "approve"],
      ],
      overdue: true,
    }),
    P({
      seq: 4,
      name: "Seminar theatre 1 backdrop",
      type: "seminar_theatre",
      hall: "Hall 1",
      locIdx: 3,
      status: "in_review",
      owner: "marketing",
      sponsor: "ToolMart",
      supplier: "Big Print Co",
      cost: 3200,
      versions: 1,
      advance: [],
    }),
    P({
      seq: 5,
      name: "Catering court floor vinyl",
      type: "floor_vinyl",
      hall: "Hall 1",
      locIdx: 4,
      status: "changes_requested",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 900,
      versions: 1,
      advance: [["Marketing sign-off", "request_changes"]],
    }),
    P({
      seq: 6,
      name: "Feature area totem",
      type: "feature_area",
      hall: "Hall 1",
      locIdx: 5,
      status: "in_review",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 8000,
      requiresDirector: true,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
      ],
      overdue: true,
    }),
    P({
      seq: 7,
      name: "Hall 2 entrance banner",
      type: "hanging_banner",
      hall: "Hall 2",
      locIdx: 6,
      status: "in_review",
      owner: "marketing",
      supplier: "Big Print Co",
      cost: 2100,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
      ],
    }),
    P({
      seq: 8,
      name: "Aisle B hanging banner",
      type: "aisle_sign",
      hall: "Hall 2",
      locIdx: 7,
      status: "approved",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 1500,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Venue approval", "approve"],
      ],
    }),
    P({
      seq: 9,
      name: "Seminar theatre 2 entrance sign",
      type: "seminar_theatre",
      hall: "Hall 2",
      locIdx: 8,
      status: "approved_with_conditions",
      owner: "marketing",
      sponsor: "ToolMart",
      supplier: "Big Print Co",
      cost: 2800,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Sales sign-off", "approve_with_conditions"],
        ["Operations sign-off", "approve"],
      ],
    }),
    P({
      seq: 10,
      name: "Networking lounge fabric wall",
      type: "fabric_graphic",
      hall: "Hall 2",
      locIdx: 9,
      status: "in_production",
      owner: "marketing",
      supplier: "Big Print Co",
      cost: 3600,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Sent to print", "confirm"],
      ],
    }),
    P({
      seq: 11,
      name: "External approach flags",
      type: "external",
      hall: "Hall 2",
      locIdx: 10,
      status: "in_production",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 4200,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Venue approval", "approve"],
        ["Sent to print", "confirm"],
      ],
    }),
    P({
      seq: 12,
      name: "Link corridor wayfinding",
      type: "foamex_board",
      hall: "Hall 2",
      locIdx: 11,
      status: "delivered",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 700,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Sent to print", "confirm"],
        ["Delivered", "confirm"],
      ],
    }),
    P({
      seq: 13,
      name: "Registration totem screens",
      type: "digital_screen",
      hall: "Hall 1",
      locIdx: 1,
      status: "delivered",
      owner: "marketing",
      supplier: "Screen Hire Ltd",
      cost: 5200,
      requiresDirector: true,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Senior management sign-off", "approve"],
        ["Sent to print", "confirm"],
        ["Delivered", "confirm"],
      ],
    }),
    P({
      seq: 14,
      name: "Hall 1 aisle signs set",
      type: "aisle_sign",
      hall: "Hall 1",
      locIdx: 2,
      status: "installed",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 3900,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Venue approval", "approve"],
        ["Sent to print", "confirm"],
        ["Delivered", "confirm"],
        ["Installed", "confirm"],
      ],
    }),
    P({
      seq: 15,
      name: "Catering signage pack",
      type: "foamex_board",
      hall: "Hall 1",
      locIdx: 4,
      status: "snagged",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 1100,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Sent to print", "confirm"],
        ["Delivered", "confirm"],
        ["Installed", "confirm"],
      ],
    }),
    P({
      seq: 16,
      name: "Sponsor wall Hall 1",
      type: "feature_area",
      hall: "Hall 1",
      locIdx: 5,
      status: "closed",
      owner: "marketing",
      sponsor: "BuildCo",
      supplier: "Big Print Co",
      cost: 2600,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Sales sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Sent to print", "confirm"],
        ["Delivered", "confirm"],
        ["Installed", "confirm"],
      ],
    }),
    P({
      seq: 17,
      name: "Gantry banner over aisle C",
      type: "hanging_banner",
      hall: "Hall 2",
      locIdx: 7,
      status: "rejected",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 2000,
      versions: 1,
      advance: [["Marketing sign-off", "reject"]],
    }),
    P({
      seq: 18,
      name: "VIP lounge entrance sign",
      type: "fabric_graphic",
      hall: "Hall 2",
      locIdx: 9,
      status: "on_hold",
      owner: "marketing",
      supplier: "Big Print Co",
      cost: 1400,
      versions: 1,
      advance: [["Marketing sign-off", "approve"]],
      onHoldFrom: "in_review",
    }),
    P({
      seq: 19,
      name: "BuildCo banner — north hall",
      type: "hanging_banner",
      hall: "Hall 1",
      locIdx: 2,
      status: "in_review",
      owner: "marketing",
      sponsor: "BuildCo",
      entitlement: "Logo on 6 hanging banners",
      supplier: "Big Print Co",
      cost: 2400,
      versions: 3,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Sales sign-off", "approve"],
        ["Operations sign-off", "approve"],
      ],
      superseded: true,
    }),
    P({
      seq: 20,
      name: "Organiser office door signs",
      type: "foamex_board",
      hall: "Hall 2",
      locIdx: 11,
      status: "awaiting_artwork",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 300,
    }),
    P({
      seq: 21,
      name: "Cloakroom signage",
      type: "foamex_board",
      hall: "Hall 1",
      locIdx: 1,
      status: "awaiting_artwork",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 250,
    }),
    P({
      seq: 22,
      name: "Press office fascia",
      type: "registration",
      hall: "Hall 2",
      locIdx: 6,
      status: "awaiting_artwork",
      owner: "marketing",
      cost: 800,
    }),
    P({
      seq: 23,
      name: "Hall 1 big screen content loop",
      type: "digital_screen",
      hall: "Hall 1",
      locIdx: 5,
      status: "draft",
      owner: "marketing",
      supplier: "Screen Hire Ltd",
      cost: 6000,
      requiresDirector: true,
    }),
    P({
      seq: 24,
      name: "Wayfinding floor arrows",
      type: "floor_vinyl",
      hall: "Hall 2",
      locIdx: 8,
      status: "draft",
      owner: "ops",
      cost: 450,
    }),
    P({
      seq: 25,
      name: "ToolMart seminar bunting",
      type: "seminar_theatre",
      hall: "Hall 2",
      locIdx: 8,
      status: "draft",
      owner: "marketing",
      sponsor: "ToolMart",
      cost: 600,
    }),
    P({
      seq: 26,
      name: "External car park totems",
      type: "external",
      hall: "Hall 2",
      locIdx: 10,
      status: "draft",
      owner: "ops",
      cost: 5400,
      requiresDirector: true,
    }),
    P({
      seq: 27,
      name: "Smoking area signage",
      type: "foamex_board",
      hall: "Hall 2",
      locIdx: 10,
      status: "draft",
      owner: "ops",
      cost: 150,
    }),
    P({
      seq: 28,
      name: "First aid point signs",
      type: "foamex_board",
      hall: "Hall 1",
      locIdx: 4,
      status: "changes_requested",
      owner: "ops",
      supplier: "Big Print Co",
      cost: 320,
      versions: 1,
      advance: [["Marketing sign-off", "request_changes"]],
    }),
    P({
      seq: 29,
      name: "BuildCo entrance feature cladding",
      type: "entrance_feature",
      hall: "Hall 1",
      locIdx: 0,
      status: "in_review",
      owner: "marketing",
      sponsor: "BuildCo",
      entitlement: "Entrance feature branding",
      supplier: "Big Print Co",
      cost: 15000,
      versions: 1,
      advance: [
        ["Marketing sign-off", "approve"],
        ["Sales sign-off", "approve"],
        ["Operations sign-off", "approve"],
        ["Venue approval", "approve"],
      ],
    }),
    P({
      seq: 30,
      name: "Recycling point signage",
      type: "foamex_board",
      hall: "Hall 2",
      locIdx: 11,
      status: "draft",
      owner: "ops",
      cost: 200,
    }),
    // Sponsorship items (separate register): sold deliverables, no location.
    P({
      seq: 31,
      name: "Branded lanyards — BuildCo",
      type: "lanyard",
      kind: "sponsorship_item",
      status: "in_review",
      owner: "marketing",
      sponsor: "BuildCo",
      supplier: "Big Print Co",
      cost: 4500,
      sale: 9000,
      orderInDays: 75,
      quantity: 3000,
      versions: 1,
      advance: [],
    }),
    P({
      seq: 32,
      name: "Show bags — BuildCo",
      type: "show_bag",
      kind: "sponsorship_item",
      status: "draft",
      owner: "marketing",
      sponsor: "BuildCo",
      supplier: "Big Print Co",
      cost: 6200,
      sale: 12500,
      orderInDays: 20,
      quantity: 2500,
    }),
    // Still for sale: one comfortably ahead, one needing a buyer this month.
    P({
      seq: 33,
      name: "Registration desk wrap",
      type: "reg_branding",
      kind: "sponsorship_item",
      status: "draft",
      owner: "marketing",
      supplier: "Big Print Co",
      cost: 1800,
      orderInDays: 120,
    }),
    P({
      seq: 34,
      name: "Water bottles",
      type: "other_sponsorship",
      kind: "sponsorship_item",
      status: "draft",
      owner: "marketing",
      cost: 2400,
      orderInDays: 18,
      quantity: 2000,
    }),
  ];

  const signageStepDefs = signageWf.steps;

  // Demo items sign off with Operations and Marketing, plus Sales when
  // sponsored and Senior management (Dana) where the plan asks for it.
  const stepIdByName = new Map(signageStepDefs.map((st) => [st.name, st.id]));
  const seedSignoffs = (plan: ItemPlan, sponsorId: string | null) => {
    const wanted: Array<[string, string | null]> = [
      ["Operations sign-off", null],
      ["Marketing sign-off", null],
    ];
    if (sponsorId) wanted.push(["Sales sign-off", null]);
    if (plan.requiresDirector) wanted.push(["Senior management sign-off", byRole.event_director]);
    return wanted
      .filter(([name]) => stepIdByName.has(name))
      .map(([name, userId]) => ({ stepId: stepIdByName.get(name)!, userId }));
  };

  // Anything with a sponsor is sponsor signage; the rest is the organiser's.
  const categoryFor = (plan: ItemPlan): "organiser" | "sponsor" =>
    plan.kind === "sponsorship_item" || plan.sponsor ? "sponsor" : "organiser";

  // Who decides each step in the demo.
  const decider: Record<string, string> = {
    "Marketing sign-off": byRole.marketing,
    "Sales sign-off": byRole.sales,
    "Operations sign-off": byRole.ops,
    "Venue approval": uid(11),
    "Senior management sign-off": byRole.event_director,
    "Sent to print": uid(14),
    Delivered: uid(14),
    Installed: byRole.ops,
  };

  /** The item's own dates for the confirmations its run has (only those not set yet). */
  const confirmationDates = (
    item: Pick<
      typeof s.signageItems.$inferSelect,
      "sentToPrintAt" | "deliveredAt" | "installedAt" | "installedBy"
    >,
    run: Array<{
      stepName: string;
      status: string;
      decidedAt: Date | null;
      decidedBy: string | null;
    }>,
  ): Partial<typeof s.signageItems.$inferInsert> => {
    const at = (name: string) =>
      run.find((i) => i.stepName === name && i.status === "confirmed" && i.decidedAt);
    const set: Partial<typeof s.signageItems.$inferInsert> = {};
    const print = at("Sent to print");
    const delivered = at("Delivered");
    const installed = at("Installed");
    if (print && !item.sentToPrintAt) set.sentToPrintAt = print.decidedAt;
    if (delivered && !item.deliveredAt) set.deliveredAt = delivered.decidedAt;
    if (installed && !item.installedAt) {
      set.installedAt = installed.decidedAt;
      if (!item.installedBy) set.installedBy = installed.decidedBy;
    }
    return set;
  };

  /**
   * Earlier seeds stopped advancing a run at its approval, so a sign the
   * demo puts at Sent to print, Delivered, Installed or Complete still
   * waited on "Sent to print". Confirm those steps on the demo items that
   * are still as seeded (same status, first round); anything a person or a
   * test has moved since is left alone. Safe to run again: it only acts on
   * steps still waiting.
   */
  const tidyConfirmations = async (
    item: typeof s.signageItems.$inferSelect,
    plan: ItemPlan,
  ): Promise<void> => {
    const confirms = (plan.advance ?? []).filter(([, d]) => d === "confirm").map(([n]) => n);
    if (confirms.length === 0) return;
    if (item.deletedAt || item.status !== plan.status || item.currentRunNumber !== 1) return;
    let run = await loadRun(db, "signage_item", item.id, 1);
    if (run.some((i) => i.stepKind === "approval" && i.status === "pending")) return;
    const entity: EntityCtx = {
      kind: "signage",
      sponsorId: item.sponsorId,
      requiresVenueApproval: item.requiresVenueApproval,
      requiresEventDirector: item.requiresEventDirector,
      costEstimate: item.costEstimate != null ? Number(item.costEstimate) : null,
      fixingMethod: item.fixingMethod,
      supplierId: item.supplierId,
      category: item.category ?? "organiser",
      signoffs: item.signoffs ?? null,
    };
    let changed = false;
    for (const stepName of confirms) {
      const inst = run.find((i) => i.stepName === stepName && i.status === "pending");
      if (!inst) continue;
      run = applyDecision(run, {
        instanceId: inst.id,
        decision: { type: "confirm" },
        decidedBy: decider[stepName] ?? byRole.ops,
        now: daysAgo(plan.overdue ? 10 : 3),
        entity,
        expectedStatus: "pending",
        expectedLockedVersionId: null,
        lockedVersionType: item.currentArtworkVersionId ? "artwork_version" : null,
        lockedVersionId: null,
        lockedSha256: null,
      }).instances;
      changed = true;
    }
    const dates = confirmationDates(item, run);
    if (changed || Object.keys(dates).length > 0) {
      await db.transaction(async (tx) => {
        if (changed) await persistRun(tx, "signage_item", item.id, run);
        if (Object.keys(dates).length > 0) {
          await tx.update(s.signageItems).set(dates).where(eq(s.signageItems.id, item.id));
        }
      });
    }
  };

  for (const plan of plans) {
    const ref = formatSignageRef("BIRM27", plan.seq);
    const exists = await db.query.signageItems.findFirst({ where: eq(s.signageItems.ref, ref) });
    if (exists) {
      await tidyConfirmations(exists, plan);
      continue;
    }

    const itemType = itemTypeRows[plan.type];
    const fixing = itemType.defaultFixingMethod ?? "freestanding";
    const requiresVenue = itemType.requiresVenueApprovalDefault || fixing === "rigged";
    const sponsorId = plan.sponsor ? sponsorRows[plan.sponsor].id : null;
    const status = plan.onHoldFrom ? "on_hold" : plan.status;

    const [item] = await db
      .insert(s.signageItems)
      .values({
        editionId: edition.id,
        ref,
        seq: plan.seq,
        name: plan.name,
        description: `${plan.name} for UKCW Birmingham 2027.`,
        kind: plan.kind ?? "signage",
        category: categoryFor(plan),
        itemTypeId: itemType.id,
        hallId: plan.hall ? hallRows[plan.hall].id : null,
        locationId: plan.locIdx != null ? (locationRows[plan.locIdx]?.id ?? null) : null,
        ownerRole: plan.owner,
        ownerUserId: plan.owner === "ops" ? byRole.ops : byRole.marketing,
        sponsorId,
        sponsorEntitlementId: plan.entitlement ? entitlementRows[plan.entitlement].id : null,
        isSponsorDeliverable: Boolean(plan.sponsor),
        widthMm: plan.kind === "sponsorship_item" ? null : 3000,
        heightMm: plan.kind === "sponsorship_item" ? null : 1000,
        quantity: plan.quantity ?? 1,
        orderByDate:
          plan.orderInDays != null
            ? new Date(NOW.getTime() + plan.orderInDays * 86_400_000).toISOString().slice(0, 10)
            : null,
        salePrice: plan.sale != null ? String(plan.sale) : null,
        soldAt: sponsorId ? daysAgo(10) : null,
        sided: "single",
        material: "Tension fabric",
        finish: "Matt",
        fixingMethod: fixing,
        requiresVenueApproval: requiresVenue,
        requiresEventDirector: plan.requiresDirector ?? false,
        signoffs: seedSignoffs(plan, sponsorId),
        costEstimate: plan.cost != null ? String(plan.cost) : null,
        supplierId: plan.supplier ? supplierRows[plan.supplier].id : null,
        installDate: "2027-10-02",
        installSlot: plan.seq % 2 === 0 ? "am" : "pm",
        status,
        previousStatus: plan.onHoldFrom ?? null,
        onHoldReason: plan.onHoldFrom ? "Awaiting sponsor confirmation" : null,
        workflowId: signageWf.workflow.id,
        currentRunNumber: plan.advance ? 1 : 0,
        createdBy: byRole.ops,
      })
      .returning();

    // Artwork versions.
    let currentVersionId: string | null = null;
    const versionCount = plan.versions ?? 0;
    for (let v = 1; v <= versionCount; v++) {
      const content = `${plan.name} — artwork v${v}`;
      const [ver] = await db
        .insert(s.artworkVersions)
        .values({
          signageItemId: item.id,
          versionNumber: v,
          filePath: `seed/${ref}-v${v}.pdf`,
          fileName: `${ref}-v${v}.pdf`,
          mimeType: "application/pdf",
          fileSize: content.length,
          sha256: sha(content),
          pageCount: 1,
          uploadedBy: plan.owner === "ops" ? byRole.ops : byRole.marketing,
          proofStatus: v === versionCount ? "proof" : "draft",
        })
        .returning();
      currentVersionId = ver.id;
    }
    if (currentVersionId) {
      await db
        .update(s.signageItems)
        .set({ currentArtworkVersionId: currentVersionId })
        .where(eq(s.signageItems.id, item.id));
    }

    // Approval run.
    if (plan.advance) {
      const entity: EntityCtx = {
        kind: "signage",
        sponsorId,
        requiresVenueApproval: requiresVenue,
        requiresEventDirector: plan.requiresDirector ?? false,
        costEstimate: plan.cost ?? null,
        fixingMethod: fixing,
        supplierId: plan.supplier ? supplierRows[plan.supplier].id : null,
        category: categoryFor(plan),
        signoffs: seedSignoffs(plan, sponsorId),
      };
      let run = createRun({
        steps: signageStepDefs,
        entity,
        settings: engineSettings,
        runNumber: 1,
        now: daysAgo(plan.overdue ? 12 : 5),
      });
      for (const [stepName, decisionType] of plan.advance) {
        const inst = run.find((i) => i.stepName === stepName && i.status === "pending");
        if (!inst) continue;
        const res = applyDecision(run, {
          instanceId: inst.id,
          decision:
            decisionType === "approve"
              ? { type: "approve" }
              : decisionType === "approve_with_conditions"
                ? {
                    type: "approve_with_conditions",
                    conditionsText: "Amend per attached notes before install.",
                  }
                : decisionType === "confirm"
                  ? { type: "confirm" }
                  : decisionType === "request_changes"
                    ? { type: "request_changes", comment: "Please revise — see comments." }
                    : { type: "reject", comment: "Does not meet the brand guidelines." },
          decidedBy: decider[stepName] ?? byRole.ops,
          now: daysAgo(plan.overdue ? 10 : 3),
          entity,
          expectedStatus: "pending",
          expectedLockedVersionId: null,
          lockedVersionType: currentVersionId ? "artwork_version" : null,
          lockedVersionId: null,
          lockedSha256: null,
        });
        run = res.instances;
        // Changes asked for or rejected ends the round. An approved round
        // carries on: Sent to print, Delivered and Installed follow it.
        if (res.entityEvent.type === "changes_requested" || res.entityEvent.type === "rejected") {
          break;
        }
      }
      if (plan.superseded) {
        const inv = invalidateOnNewVersion(run, { entity, now: daysAgo(1) });
        run = inv.instances;
      }
      if (plan.overdue) {
        run = run.map((i) => (i.status === "pending" ? { ...i, dueAt: daysAgo(4) } : i));
      }
      const dates = confirmationDates(item, run);
      await db.transaction(async (tx) => {
        await persistRun(tx, "signage_item", item.id, run);
        if (Object.keys(dates).length > 0) {
          await tx.update(s.signageItems).set(dates).where(eq(s.signageItems.id, item.id));
        }
      });
    }

    // A snag on the snagged item.
    if (plan.status === "snagged") {
      await db.insert(s.snags).values({
        editionId: edition.id,
        signageItemId: item.id,
        description: "Corner delaminating on the catering court panel.",
        severity: "medium",
        assignedSupplierId: supplierRows["Big Print Co"].id,
        status: "open",
      });
    }
  }
  // Counter continues from the highest existing seq — never backwards, so a
  // re-seed can't hand out refs that live items already use.
  await db
    .insert(s.editionCounters)
    .values({ editionId: edition.id, key: "signage", value: 30 })
    .onConflictDoNothing();
  await client`
    UPDATE edition_counters ec
    SET value = GREATEST(ec.value, (SELECT COALESCE(max(seq), 0) FROM signage_items si WHERE si.edition_id = ec.edition_id AND si.kind IN ('signage', 'sponsorship_item')))
    WHERE ec.edition_id = ${edition.id} AND ec.key = 'signage'`;

  // ------------------------------------------------------------ stand designs
  // One organiser stand, set up and waiting for its design: Operations and
  // Marketing approve it, then its panels.
  const standWfId = await ensureStandDesignWorkflow(db, org.id);
  const standRef = formatStandDesignRef("BIRM27", 1);
  if (!(await db.query.signageItems.findFirst({ where: eq(s.signageItems.ref, standRef) }))) {
    const standSteps = await db
      .select({ id: s.workflowSteps.id, name: s.workflowSteps.name })
      .from(s.workflowSteps)
      .where(eq(s.workflowSteps.workflowId, standWfId));
    const stepFor = (name: string) => standSteps.find((st) => st.name === name)?.id;
    const plan = [
      ["Operations sign-off", byRole.ops],
      ["Marketing sign-off", null],
    ]
      .filter(([name]) => stepFor(name as string))
      .map(([name, userId]) => ({
        stepId: stepFor(name as string)!,
        userId: userId as string | null,
      }));
    await db.insert(s.signageItems).values({
      editionId: edition.id,
      ref: standRef,
      seq: STAND_SEQ_BASE + 1,
      name: "Feature stand — main entrance",
      description:
        "Organiser feature stand at the Hall 1 entrance: welcome desk and show graphics.",
      kind: "stand_design",
      category: "organiser",
      signoffs: plan.length ? plan : null,
      hallId: hallRows["Hall 1"].id,
      standNumber: "A01",
      widthMm: 6000,
      depthMm: 4000,
      heightMm: 3500,
      ownerRole: "ops",
      ownerUserId: byRole.ops,
      workflowId: standWfId,
      createdBy: byRole.ops,
    });
  }
  await db
    .insert(s.editionCounters)
    .values([
      { editionId: edition.id, key: "stand_design", value: 1 },
      { editionId: edition.id, key: "stand_item", value: 1 },
    ])
    .onConflictDoNothing();

  // -------------------------------------------------------- stand submissions
  type StandPlan = {
    exhibitorIdx: number;
    status: typeof s.standSubmissions.$inferSelect.status;
    complex?: boolean;
    height?: number;
    advance?: Array<[string, "approve" | "approve_with_conditions" | "request_changes"]>;
    outcome?: "approved" | "approved_with_conditions" | null;
    conditions?: string;
  };
  const standPlans: StandPlan[] = [
    {
      exhibitorIdx: 0,
      status: "in_review",
      complex: true,
      height: 5200,
      advance: [["Ops completeness and rules check", "approve"]],
    }, // engineer pending
    { exhibitorIdx: 1, status: "in_review", height: 3400, advance: [] }, // ops completeness pending
    {
      exhibitorIdx: 2,
      status: "changes_requested",
      height: 3800,
      advance: [["Ops completeness and rules check", "request_changes"]],
    },
    {
      exhibitorIdx: 3,
      status: "approved_with_conditions",
      height: 3000,
      advance: [
        ["Ops completeness and rules check", "approve"],
        ["H&S review (RAMS, insurance)", "approve"],
        ["Venue approval", "approve"],
        ["Ops final outcome", "approve_with_conditions"],
      ],
      outcome: "approved_with_conditions",
      conditions: "Handrail detail to be verified onsite before opening.",
    },
    {
      exhibitorIdx: 4,
      status: "approved",
      height: 2900,
      advance: [
        ["Ops completeness and rules check", "approve"],
        ["H&S review (RAMS, insurance)", "approve"],
        ["Venue approval", "approve"],
        ["Ops final outcome", "approve"],
      ],
      outcome: "approved",
    },
    { exhibitorIdx: 5, status: "not_submitted" },
    { exhibitorIdx: 6, status: "not_submitted" },
    { exhibitorIdx: 7, status: "not_submitted" },
  ];

  const standDeciders: Record<string, string> = {
    "Ops completeness and rules check": byRole.ops,
    "Structural engineer review": uid(12),
    "H&S review (RAMS, insurance)": uid(13),
    "Venue approval": uid(11),
    "Ops final outcome": byRole.ops,
    "Onsite build check": byRole.ops,
  };

  for (const sp of standPlans) {
    const exhibitor = exhibitorRows[sp.exhibitorIdx];
    const ref = formatStandRef("BIRM27", exhibitor.standNumber);
    const exists = await db.query.standSubmissions.findFirst({
      where: eq(s.standSubmissions.ref, ref),
    });
    if (exists) continue;

    const submitted = sp.status !== "not_submitted";
    const isComplex = sp.complex ?? false;
    await db.transaction(async (tx) => {
      const [sub] = await tx
        .insert(s.standSubmissions)
        .values({
          editionId: edition.id,
          exhibitorId: exhibitor.id,
          ref,
          contractorId: exhibitor.contractorId,
          submissionVersion: 1,
          maxHeightMm: sp.height ?? null,
          hasRigging: isComplex,
          isComplex,
          status: sp.status,
          outcome: sp.outcome ?? null,
          conditionsText: sp.conditions ?? null,
          submittedAt: submitted ? daysAgo(6) : null,
          submittedBy: submitted ? uid(15) : null,
          workflowId: standWf.workflow.id,
          currentRunNumber: submitted ? 1 : 0,
          createdBy: byRole.ops,
        })
        .returning();

      if (submitted) {
        // Required documents for the submission.
        for (const docType of ["plan", "elevation", "rams", "insurance_pl"] as const) {
          const content = `${ref} ${docType}`;
          await tx.insert(s.documents).values({
            organisationId: org.id,
            editionId: edition.id,
            entityType: "stand_submission",
            entityId: sub.id,
            docType,
            filePath: `seed/${ref}-${docType}.pdf`,
            fileName: `${ref}-${docType}.pdf`,
            mimeType: "application/pdf",
            fileSize: content.length,
            sha256: sha(content),
            submissionVersion: 1,
            expiresAt: docType === "insurance_pl" ? "2027-09-20" : null,
            uploadedBy: uid(15),
            isExternalUpload: true,
          });
        }

        const entity: EntityCtx = {
          kind: "stand",
          isComplex,
          venueRequiresStandApproval: true,
        };
        let run = createRun({
          steps: standWf.steps,
          entity,
          settings: engineSettings,
          runNumber: 1,
          now: daysAgo(6),
        });
        for (const [stepName, decisionType] of sp.advance ?? []) {
          const inst = run.find((i) => i.stepName === stepName && i.status === "pending");
          if (!inst) continue;
          const res = applyDecision(run, {
            instanceId: inst.id,
            decision:
              decisionType === "approve"
                ? { type: "approve" }
                : decisionType === "approve_with_conditions"
                  ? {
                      type: "approve_with_conditions",
                      conditionsText: sp.conditions ?? "See conditions.",
                    }
                  : {
                      type: "request_changes",
                      comment: "Structural calculations are missing for the raised floor.",
                    },
            decidedBy: standDeciders[stepName] ?? byRole.ops,
            now: daysAgo(4),
            entity,
            expectedStatus: "pending",
            expectedLockedVersionId: "1",
            lockedVersionType: "submission_version",
            lockedVersionId: "1",
            lockedSha256: null,
          });
          run = res.instances;
          if (res.entityEvent.type !== "none") break;
        }
        await persistRun(tx, "stand_submission", sub.id, run);
      }
    });
  }

  // ------------------------------------------------- v1.5 demo data
  // Categorise any items seeded before the category column existed.
  await client`
    UPDATE signage_items SET category = CASE
      WHEN sponsor_id IS NOT NULL OR kind = 'sponsorship_item' THEN 'sponsor'::signage_category
      ELSE 'organiser'::signage_category
    END
    WHERE category IS NULL`;

  // Example per-user override: Marcus (marketing) may also edit costs.
  await db
    .update(s.memberships)
    .set({ permissionOverrides: { "costs.edit": true } })
    .where(and(eq(s.memberships.userId, uid(3)), eq(s.memberships.organisationId, org.id)));

  // Demo personal task on Olivia's My Work list, linked to the first item.
  const demoTaskTitle = "Chase NEC about rigging slot confirmation";
  const existingTask = await db.query.tasks.findFirst({
    where: and(eq(s.tasks.organisationId, org.id), eq(s.tasks.title, demoTaskTitle)),
  });
  if (!existingTask) {
    const firstItem = await db.query.signageItems.findFirst({
      where: eq(s.signageItems.ref, formatSignageRef("BIRM27", 1)),
    });
    await db.insert(s.tasks).values({
      organisationId: org.id,
      editionId: edition.id,
      title: demoTaskTitle,
      notes: "The rigging plan needs the venue's slot confirmation before install week.",
      dueDate: new Date(NOW.getTime() + 7 * 86_400_000).toISOString().slice(0, 10),
      assignedToUserId: byRole.ops,
      createdByUserId: byRole.admin,
      entityType: firstItem ? "signage_item" : null,
      entityId: firstItem?.id ?? null,
    });
    // A job in progress with subtasks, one of them late.
    const iso = (days: number) =>
      new Date(NOW.getTime() + days * 86_400_000).toISOString().slice(0, 10);
    const [build] = await db
      .insert(s.tasks)
      .values({
        organisationId: org.id,
        editionId: edition.id,
        title: "Finalise the Hall 1 wayfinding plan",
        status: "in_progress",
        dueDate: iso(10),
        assignedToUserId: byRole.ops,
        createdByUserId: byRole.ops,
      })
      .returning();
    await db.insert(s.tasks).values([
      {
        organisationId: org.id,
        editionId: edition.id,
        parentTaskId: build.id,
        title: "Walk the hall with the venue",
        status: "done",
        dueDate: iso(-5),
        completedAt: NOW,
        assignedToUserId: byRole.ops,
        createdByUserId: byRole.ops,
      },
      {
        organisationId: org.id,
        editionId: edition.id,
        parentTaskId: build.id,
        title: "Send sign positions to the printer",
        dueDate: iso(-1),
        assignedToUserId: byRole.ops,
        createdByUserId: byRole.ops,
      },
    ]);
  }

  console.log("Seed complete.");
  await client.end();
}

/** The departments a new organisation starts with (renamed or added to in Users). */
const STARTER_DEPARTMENTS = [
  { name: "Operations", defaultFor: ["organiser", "sponsor"], signsLast: false },
  { name: "Marketing", defaultFor: ["organiser", "sponsor"], signsLast: false },
  { name: "Sales", defaultFor: ["sponsor"], signsLast: false },
  { name: "Senior management", defaultFor: ["organiser", "sponsor"], signsLast: true },
];

/**
 * SEED_MODE=starter: a real organisation with nothing in it yet but what
 * every organisation needs. Safe to run twice.
 */
async function firstAdmin(org: typeof s.organisations.$inferSelect, email: string) {
  // The first admin. An existing account gets the membership; a demo
  // address (…@….test) gets an account for demo sign-in; anyone else gets an
  // invitation that turns into the membership when they first sign in.
  const existing = await db.query.users.findFirst({ where: eq(s.users.email, email) });
  let adminNote: string;
  if (existing) {
    const other = await db.query.memberships.findFirst({
      where: eq(s.memberships.userId, existing.id),
    });
    if (other && other.organisationId !== org.id) {
      throw new Error(`${email} already belongs to another organisation`);
    }
    await db
      .insert(s.memberships)
      .values({ userId: existing.id, organisationId: org.id, role: "admin" })
      .onConflictDoNothing();
    adminNote = `${email} is an admin (existing account).`;
  } else if (email.endsWith(".test")) {
    const [user] = await db
      .insert(s.users)
      .values({
        id: randomUUID(),
        email,
        fullName: process.env.FIRST_ADMIN_NAME?.trim() ?? "",
        emailVerified: true,
      })
      .returning();
    await db
      .insert(s.memberships)
      .values({ userId: user.id, organisationId: org.id, role: "admin" })
      .onConflictDoNothing();
    adminNote = `${email} is an admin (demo sign-in).`;
  } else {
    const open = await db.query.staffInvites.findFirst({
      where: and(
        eq(s.staffInvites.organisationId, org.id),
        eq(s.staffInvites.invitedEmail, email),
        isNull(s.staffInvites.acceptedAt),
        isNull(s.staffInvites.revokedAt),
      ),
    });
    // The invitation link is printed (nothing emails it until Resend is set up);
    // each run makes a fresh one, so the newest printed link is the one that works.
    const token = randomBytes(24).toString("base64url");
    if (open) {
      await db
        .update(s.staffInvites)
        .set({ inviteTokenHash: sha(token), updatedAt: new Date() })
        .where(eq(s.staffInvites.id, open.id));
    } else {
      await db.insert(s.staffInvites).values({
        organisationId: org.id,
        invitedEmail: email,
        fullName: process.env.FIRST_ADMIN_NAME?.trim() ?? "",
        role: "admin",
        // No expiry: the first admin may not sign in straight away.
        expiresAt: null,
        inviteTokenHash: sha(token),
      });
    }
    const base = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "http://localhost:3000").replace(
      /\/$/,
      "",
    );
    adminNote = `${email} is invited as admin: open ${base}/invite/${token} to choose a password.`;
  }

  return adminNote;
}

async function starter() {
  const workspaceOnly = process.env.SEED_MODE === "workspace";
  const email = workspaceOnly ? undefined : process.env.FIRST_ADMIN_EMAIL?.trim().toLowerCase();
  if (!workspaceOnly && (!email || !email.includes("@"))) {
    throw new Error("Set FIRST_ADMIN_EMAIL to the first admin's email address");
  }
  const orgName = process.env.ORG_NAME?.trim() || "My organisation";
  const slug =
    process.env.ORG_SLUG?.trim() ||
    orgName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") ||
    "organisation";
  const [org] = await db
    .insert(s.organisations)
    .values({ name: orgName, slug, brandName: organisationBrand(process.env.BRAND_NAME) })
    .onConflictDoUpdate({ target: s.organisations.slug, set: { name: orgName } })
    .returning();

  await seedAdditionalTeams(org.id);
  const adminNote = email ? await firstAdmin(org, email) : null;
  for (const [i, d] of STARTER_DEPARTMENTS.entries()) {
    await db
      .insert(s.departments)
      .values({
        organisationId: org.id,
        name: d.name,
        sortOrder: i + 1,
        signsLast: d.signsLast,
        defaultFor: d.defaultFor,
      })
      .onConflictDoNothing();
  }
  const workflowId = await ensureSignageWorkflow(db, org.id);

  for (const [i, it] of ITEM_TYPE_DEFS.entries()) {
    await db
      .insert(s.itemTypes)
      .values({
        organisationId: org.id,
        sortOrder: i,
        defaultWorkflowId: workflowId,
        format: formatFor(it),
        ...it,
      })
      .onConflictDoNothing();
  }
  for (const [i, name] of SERVICE_NAMES.entries()) {
    await db
      .insert(s.supplierServices)
      .values({ organisationId: org.id, name, sortOrder: i + 1 })
      .onConflictDoNothing();
  }

  console.log(`Starter organisation "${org.name}" (${org.slug}) is ready.`);
  if (!adminNote) {
    console.log("Workspace created without granting user access.");
    await client.end();
    return;
  }
  console.log(adminNote);
  console.log("Next: sign in, and the app asks for the first event.");
  await client.end();
}

const starterMode =
  process.env.SEED_MODE === "workspace" ||
  process.env.SEED_MODE === "starter" ||
  process.argv.includes("--starter");

(starterMode ? starter() : main()).catch((err) => {
  console.error(err);
  process.exit(1);
});

async function seedAdditionalTeams(organisationId: string) {
  const { additionalDepartments } = await import("../../domain/department-setup");
  await db
    .insert(s.departments)
    .values(
      additionalDepartments.map((name, i) => ({
        organisationId,
        name,
        sortOrder: 101 + i,
        signsOff: false,
      })),
    )
    .onConflictDoNothing();
}
