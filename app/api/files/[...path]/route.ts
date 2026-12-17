import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/actor";
import { editionScope, seesEdition } from "@/lib/authz";
import { getObject, type Bucket } from "@/lib/storage";

const BUCKETS: Bucket[] = ["artwork", "documents", "photos", "floorplans", "exports"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Types that are safe to render inline. Anything else (SVG included — it can
// carry scripts) downloads as an attachment; previews of SVGs are rasterised.
const INLINE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

/**
 * Local-backend file serving (development/demo). Bucket deployments issue
 * signed URLs instead and never hit this route. Requires a signed-in session;
 * record-level scoping is enforced where files are listed, and paths are
 * unguessable (uuid segment per file).
 */
export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { path } = await params;
  const [bucket, ...rest] = path;
  // Delivery evidence must always pass the team and event checks in /api/delivery-proof.
  if (
    !BUCKETS.includes(bucket as Bucket) ||
    rest.length === 0 ||
    rest[2] === "delivery" ||
    rest.some((part) => part === "." || part === ".." || /[\\/]/.test(part))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  // Users → Events: a team member limited to some events gets nothing from
  // another organisation's folder or another event's (paths are
  // org/edition|org/entity/id/file — lib/storage.ts buildStoragePath).
  if (session.actor.kind === "staff" && editionScope(session.actor) !== null) {
    const [orgSegment, editionSegment] = rest;
    if (
      orgSegment !== session.organisation.id ||
      (editionSegment && UUID.test(editionSegment) && !seesEdition(session.actor, editionSegment))
    ) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
  }
  const fileName = rest[rest.length - 1];
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  const wantsInline = new URL(req.url).searchParams.get("inline") === "1";
  const inlineType = wantsInline ? INLINE_TYPES[ext] : undefined;
  try {
    const data = await getObject(bucket as Bucket, rest.join("/"));
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": inlineType ?? "application/octet-stream",
        "Content-Disposition": `${inlineType ? "inline" : "attachment"}; filename="${fileName}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
