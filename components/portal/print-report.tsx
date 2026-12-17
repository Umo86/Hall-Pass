"use client";
import { Button } from "@/components/ui/button";
import { Printer } from "lucide-react";
export function PrintReport() {
  return (
    <Button
      variant="outline"
      className="print:hidden"
      onClick={(e) => {
        const report = e.currentTarget.closest("[data-sponsor-report]");
        if (!report) return;
        report.setAttribute("data-print-report", "");
        window.addEventListener("afterprint", () => report.removeAttribute("data-print-report"), {
          once: true,
        });
        window.print();
      }}
    >
      <Printer aria-hidden />
      Print or save PDF
    </Button>
  );
}
