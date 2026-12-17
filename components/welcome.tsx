import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { Wordmark } from "@/components/wordmark";
export function Welcome({
  brandName,
  children,
  home = false,
}: {
  brandName: string;
  children: ReactNode;
  home?: boolean;
}) {
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-white text-[#14213e] md:grid-cols-2 md:grid-rows-1">
      <aside
        className={
          "relative isolate overflow-hidden bg-[#101d40] text-white md:sticky md:top-0 md:h-dvh " +
          (home ? "h-[40svh]" : "h-36")
        }
      >
        <Image
          src="/images/exhibition.webp"
          alt="Event organisers overlooking a London exhibition and conference stage"
          fill
          unoptimized
          priority
          className="object-cover object-[center_52%]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#061533]/90 via-[#061533]/30 to-transparent md:from-[#061533]/40 md:via-transparent" />
        <Link
          href="/"
          className="absolute left-6 top-6 flex flex-col md:left-10 md:top-10 lg:left-12 lg:top-12"
        >
          <Wordmark name={brandName} className="leading-tight text-white" />
          <span className="ml-10 text-[10px] font-bold uppercase tracking-[0.16em] text-blue-100">
            Event management
          </span>
        </Link>
      </aside>
      <main
        id="main"
        className="flex min-w-0 items-center justify-center px-6 py-8 sm:px-10 md:py-12"
      >
        <div className={home ? "w-full max-w-md" : "w-full max-w-[388px]"}>{children}</div>
      </main>
    </div>
  );
}
