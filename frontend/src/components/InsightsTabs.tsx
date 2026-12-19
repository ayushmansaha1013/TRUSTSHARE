"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, ShieldAlert } from "lucide-react";

export default function InsightsTabs() {
  const pathname = usePathname();

  const tabClass = (active: boolean) =>
    `inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition ${
      active
        ? "bg-neutral-900 text-white font-semibold"
        : "text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100"
    }`;

  return (
    <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-neutral-200 mb-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <Link href="/analytics" className={tabClass(pathname === "/analytics")}>
        <BarChart3 className="w-3.5 h-3.5" />
        Usage &amp; Reports
      </Link>
      <Link href="/security" className={tabClass(pathname === "/security")}>
        <ShieldAlert className="w-3.5 h-3.5" />
        Security &amp; Audit
      </Link>
    </div>
  );
}
