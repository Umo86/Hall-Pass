import type { Metadata } from "next";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { brandName } from "@/lib/config";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

export const metadata: Metadata = {
  title: {
    default: brandName,
    template: `%s · ${brandName}`,
  },
  description: "Manage event sponsorship, signage, approvals and onsite delivery.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className="h-full antialiased">
      <body className="font-sans min-h-full flex flex-col">
        <a
          href="#main"
          className="bg-background sr-only rounded-md border px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60]"
        >
          Skip to content
        </a>
        <NuqsAdapter>{children}</NuqsAdapter>
        <Toaster />
      </body>
    </html>
  );
}
