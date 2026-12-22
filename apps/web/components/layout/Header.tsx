import Link from "next/link";

import { loadLastSeason } from "@/lib/seasons";

import { AccountMenu } from "../auth/AccountMenu";
import { ThemeToggle } from "./ThemeToggle";

// Server component: the "Seasons" link goes to the newest season the API knows about.
export async function Header() {
  const season = await loadLastSeason();
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex h-14 max-w-[var(--content-max)] items-center justify-between px-[var(--gutter)]">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span aria-hidden className="inline-block h-3 w-3 rounded-sm bg-accent" />
          TrackSync
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 text-sm">
          <Link
            href={`/seasons/${season}`}
            className="whitespace-nowrap rounded-md px-2 py-2 text-muted hover:bg-surface-muted hover:text-fg sm:px-3"
          >
            Seasons
          </Link>
          <Link href="/chat" className="whitespace-nowrap rounded-md px-2 py-2 text-muted hover:bg-surface-muted hover:text-fg sm:px-3">
            Chat
          </Link>
          {/* From tablets up; phones reach it from the footer (the header is full there). */}
          <Link
            href="/predict"
            className="hidden whitespace-nowrap rounded-md px-3 py-2 text-muted hover:bg-surface-muted hover:text-fg sm:inline-flex"
          >
            Predict
          </Link>
          {/* From laptops up; phones and tablets reach it from the footer. */}
          <Link
            href="/play"
            className="hidden whitespace-nowrap rounded-md px-3 py-2 text-muted hover:bg-surface-muted hover:text-fg md:inline-flex"
          >
            Play
          </Link>
          {/* Hidden on phones, where the header is full; the footer links it there. */}
          <Link
            href="/how-its-built"
            className="hidden whitespace-nowrap rounded-md px-3 py-2 text-muted hover:bg-surface-muted hover:text-fg md:inline-flex"
          >
            How it&apos;s built
          </Link>
          <AccountMenu />
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
