// Only the canonical production host routes to the VPS. No database client here.
import { mkdir, writeFile } from "node:fs/promises";
await mkdir("gateway", { recursive: true });
await writeFile(
  "gateway/404.html",
  "<!doctype html><title>HallPass</title>Open the configured HallPass website.",
);
