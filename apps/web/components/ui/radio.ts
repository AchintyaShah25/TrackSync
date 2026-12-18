import type { KeyboardEvent } from "react";

/**
 * Keyboard behaviour of the WAI-ARIA radio group (decision 0042): the group is one Tab
 * stop (the checked option, or the first enabled one), arrow keys move and select, Home
 * and End jump to the ends, disabled options are skipped.
 */
export function radioTabIndex<T>(value: T, current: T, options: { value: T; disabled?: boolean }[]): 0 | -1 {
  const checkedEnabled = options.some((o) => o.value === current && !o.disabled);
  if (checkedEnabled) return value === current ? 0 : -1;
  const first = options.find((o) => !o.disabled);
  return first?.value === value ? 0 : -1;
}

export function radioKeyDown<T>(
  e: KeyboardEvent<HTMLElement>,
  current: T,
  options: { value: T; disabled?: boolean }[],
  onChange: (v: T) => void,
) {
  const enabled = options.map((o, i) => ({ ...o, i })).filter((o) => !o.disabled);
  if (!enabled.length) return;
  const at = Math.max(
    0,
    enabled.findIndex((o) => o.value === current),
  );
  let next: number;
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = (at + 1) % enabled.length;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = (at - 1 + enabled.length) % enabled.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = enabled.length - 1;
      break;
    default:
      return;
  }
  e.preventDefault();
  const target = enabled[next];
  onChange(target.value);
  const radios = e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]');
  radios?.[target.i]?.focus();
}
