"use client";

import { useState } from "react";

import { ApiError } from "@/lib/api/client";
import { NICKNAME_RULE, nicknameProblem } from "@/lib/predictions";
import { useSetPlayer } from "@/lib/queries/predictions";

import { Button } from "../ui/Button";

/** Choose or change the public leaderboard nickname (checked again on the server, 0053). */
export function NicknameForm({ current, onSaved }: { current: string | null; onSaved?: () => void }) {
  const [value, setValue] = useState(current ?? "");
  const [touched, setTouched] = useState(false);
  const save = useSetPlayer();
  const local = nicknameProblem(value);
  const serverError = save.error instanceof ApiError ? save.error.message : save.error ? "Could not save; try again." : null;
  const message = (touched && local) || serverError;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!local) save.mutate(value, { onSuccess: () => onSaved?.() });
      }}
    >
      <label htmlFor="nickname" className="text-sm font-medium">
        {current ? "Nickname" : "Choose a public nickname"}
      </label>
      <p className="text-xs text-subtle" id="nickname-help">
        Shown on the leaderboard instead of your email. {NICKNAME_RULE}; nothing rude or impersonating anyone.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          id="nickname"
          value={value}
          maxLength={40}
          onChange={(e) => {
            setValue(e.target.value);
            save.reset();
          }}
          onBlur={() => setTouched(true)}
          aria-describedby="nickname-help nickname-status"
          aria-invalid={!!message}
          className="h-10 min-w-0 flex-1 rounded-md border border-border bg-surface px-3 text-sm sm:max-w-xs"
          autoComplete="nickname"
        />
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : current ? "Change" : "Save nickname"}
        </Button>
      </div>
      <p id="nickname-status" aria-live="polite" className={message ? "text-sm text-danger" : "text-sm text-muted"}>
        {message ?? (save.isSuccess ? `Saved as ${save.data.nickname}.` : "")}
      </p>
    </form>
  );
}
