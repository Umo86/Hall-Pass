"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveSafety } from "@/app/actions/safety";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
export function SafetyUpload(ids: { editionId: string; recordId: string; sequence: number }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <form
      method="post"
      className="grid min-w-0 gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        try {
          const result = await saveSafety(
            { ...ids, action: "upload", notes: f.get("notes"), reviewDate: f.get("reviewDate") },
            f.get("file") as File,
          );
          if (result.ok) router.refresh();
          else setError(result.error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        Document reference and scope
        <Input name="notes" required maxLength={1500} />
      </label>
      <label>
        Next review or expiry date
        <Input type="date" name="reviewDate" required />
      </label>
      <label>
        Evidence · PDF, JPEG or PNG up to 4 MB
        <Input type="file" name="file" required accept="application/pdf,image/jpeg,image/png" />
      </label>
      <p>Submitting a replacement supersedes any approval and pauses linked work pending review.</p>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>Submit document for review</Button>
    </form>
  );
}
