"use client";

import { useEffect } from "react";

import { ErrorState } from "@/components/ui/States";

// Error boundaries must be Client Components; Next 16 passes `retry`. Server errors arrive
// with a `digest` that matches Vercel's function log; it is shown as the reference and
// logged to the console (decision 0041).
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error("page error", error);
  }, [error]);
  return (
    <div className="py-12">
      <ErrorState message="We couldn't load this page." error={error} onRetry={retry} />
    </div>
  );
}
