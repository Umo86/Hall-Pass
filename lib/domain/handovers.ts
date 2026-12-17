import type { IncludedLine } from "./sponsorship-packages";

export const teamNames = { marketing: "Marketing", ops: "Operations" };
export type DeliveryTeam = keyof typeof teamNames;
export type Route = "both" | DeliveryTeam;
export type Routing = IncludedLine & { route: Route; days: number };
export type WorkLine = { benefit: string; team: DeliveryTeam; due: string };

// Suggestions are visible and editable before a sale. Unclassified benefits go to both teams.
export function suggestRouting(lines: readonly IncludedLine[]): Routing[] {
  const source: readonly IncludedLine[] = lines.length
    ? lines
    : [{ description: "Sponsor activation", quantity: 1 }];
  return source.map((line) => {
    const digital =
      /website|newsletter|email|social|digital|online|campaign|press release|app listing/i.test(
        line.description,
      );
    const physical =
      /fascia|lanyard|banner|floor|signage|bag|stand |stage|print|entrance|installation/i.test(
        line.description,
      );
    return {
      ...line,
      route: line.route ?? (digital === physical ? "both" : digital ? "marketing" : "ops"),
      days: line.days ?? (digital && !physical ? 28 : 14),
    };
  });
}

export function dueBefore(open: string, days: number) {
  const date = new Date(open + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export function packageWork(lines: Routing[], open: string): WorkLine[] {
  const work = lines.flatMap((line) => {
    const teams: DeliveryTeam[] = line.route === "both" ? ["marketing", "ops"] : [line.route];
    return teams.map((team) => ({
      team,
      due: dueBefore(open, line.days),
      benefit: (line.quantity > 1 ? `${line.quantity} × ` : "") + line.description,
    }));
  });
  // A single-channel sale still needs a scope check by the other team.
  // Do not imply that an extra customer benefit has been sold.
  for (const team of ["marketing", "ops"] as const) {
    if (work.length && !work.some((w) => w.team === team))
      work.push({
        team,
        benefit:
          team === "ops"
            ? "Review onsite requirements and confirm whether production is needed"
            : "Review sponsor assets and confirm whether promotion is needed",
        due: dueBefore(open, 28),
      });
  }
  return work;
}

export function standardWork(
  source: "item" | "stand",
  open: string,
  orderBy?: string | null,
): WorkLine[] {
  const stand = source === "stand";
  const opsDue = orderBy ?? dueBefore(open, stand ? 28 : 14);
  const marketingDue = dueBefore(open, stand ? 21 : 28);
  return [
    {
      team: "marketing",
      benefit: stand
        ? "Collect exhibitor details and publish the listing"
        : "Collect sponsor assets and confirm artwork",
      due: !stand && opsDue < marketingDue ? opsDue : marketingDue,
    },
    {
      team: "ops",
      benefit: stand
        ? "Confirm stand allocation, documents and services"
        : "Arrange production, delivery and installation",
      due: opsDue,
    },
  ];
}

export function standState(
  space: { soldAt: Date | string | null; holdUntil: string | null },
  today: string,
) {
  return space.soldAt
    ? "Sold"
    : space.holdUntil && space.holdUntil >= today
      ? "On hold"
      : "Available";
}
