"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { RACE_TABS, type RaceView } from "@/lib/raceViews";

import { cn } from "../ui/cn";

/** Race view tabs; `views` lists the ones this race can fill (decision 0046). */
export function RaceTabs({ base, views }: { base: string; views: RaceView[] }) {
  const pathname = usePathname();
  const tabs = RACE_TABS.filter((t) => views.includes(t.view));
  return (
    <nav aria-label="Race views" className="-mx-[var(--gutter)] overflow-x-auto px-[var(--gutter)]">
      <ul className="flex gap-1 border-b border-border">
        {tabs.map((t) => {
          const href = t.view ? `${base}/${t.view}` : base;
          const active = pathname === href;
          return (
            <li key={t.label}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-block whitespace-nowrap border-b-2 px-3 py-2 text-sm",
                  active ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg",
                )}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
