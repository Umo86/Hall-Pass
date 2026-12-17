import { safetyState, riskScores, prompts } from "@/lib/domain/safety";
import type { safetyRecords } from "@/lib/db/schema";
import { formatDate, formatDateTime } from "@/lib/format";

type Entry = { entry: typeof safetyRecords.$inferSelect; actor: string | null };
export async function registerFile(
  rows: Entry[],
  code: string,
  today: string,
  kind: "xlsx" | "pdf",
) {
  const records = rows.map(({ entry: r, actor }) => {
    const f = r.contents,
      s = riskScores(f);
    return [
      f.kind,
      f.title,
      f.location,
      f.people,
      f.hazard,
      f.controls,
      f.actions,
      f.responsible,
      formatDate(f.reviewDate),
      s?.initial ?? "",
      s?.residual ?? "",
      safetyState(r, today),
      r.version,
      actor ?? "",
      formatDateTime(r.createdAt),
      r.comment ?? "",
      r.digest,
      f.jobName ?? "",
      f.contractor ?? "",
      f.attachment?.name ?? "",
      f.attachment?.sha256 ?? "",
    ];
  });
  const titles = [
    "Type",
    "Activity",
    "Location",
    "People",
    "Hazard or scope",
    "Controls or response",
    "Actions",
    "Responsible",
    "Review or expiry",
    "Initial",
    "Residual",
    "Status",
    "Version",
    "Last action by",
    "Last action",
    "Notes",
    "SHA-256",
    "Operations job",
    "Contractor",
    "File",
    "File SHA-256",
  ];
  let file: Blob;
  if (kind === "xlsx") {
    const { Workbook } = await import("exceljs");
    const book = new Workbook();
    const sheet = book.addWorksheet("Safety register", {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    sheet.columns = titles.map((header) => ({ header, width: 26 }));
    sheet.getRow(1).font = { bold: true };
    sheet.addRows(records);
    sheet.autoFilter = "A1:U1";
    file = new Blob([await book.xlsx.writeBuffer()], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  } else {
    const { renderToBuffer, Document, Page, Text } = await import("@react-pdf/renderer");
    file = new Blob(
      [
        new Uint8Array(
          await renderToBuffer(
            <Document>
              {records.map((values, i) => (
                <Page
                  size="A4"
                  key={rows[i].entry.id}
                  style={{ padding: 40, fontSize: 10, lineHeight: 1.4 }}
                >
                  <Text style={{ fontSize: 17, marginBottom: 10 }}>
                    {code} · Safety register · {formatDate(today)}
                  </Text>
                  {values.map((v, j) =>
                    v !== "" ? (
                      <Text key={j} style={{ marginBottom: 6 }}>
                        {j >= 4 && j <= 6 ? prompts[rows[i].entry.contents.kind][j - 4] : titles[j]}{" "}
                        · {v}
                      </Text>
                    ) : null,
                  )}
                  <Text fixed style={{ position: "absolute", bottom: 20, left: 40, fontSize: 9 }}>
                    Snapshot only. Check the current register before use.
                  </Text>
                </Page>
              ))}
            </Document>,
          ),
        ),
      ],
      { type: "application/pdf" },
    );
  }
  return file;
}
