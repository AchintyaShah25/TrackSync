"use client";

import { cn } from "./cn";
import { radioKeyDown, radioTabIndex } from "./radio";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

/** Accessible segmented control (radio group) used for session pickers. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit shrink-0 self-start rounded-md border border-border bg-surface p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={o.disabled}
          tabIndex={radioTabIndex(o.value, value, options)}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => radioKeyDown(e, value, options, onChange)}
          className={cn(
            "h-8 whitespace-nowrap rounded-[calc(var(--radius-md)-2px)] px-3 text-sm transition-colors disabled:opacity-40",
            o.value === value ? "bg-surface-muted font-medium text-fg" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
