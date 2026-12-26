"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/AuthProvider";

import { apiGet, apiPut, paths } from "../api/client";
import type { MyVote, OpenVoteResponse, Verdict, VoteIn } from "../api/types";

// Fan verdict (decision 0055).

export function useVerdict(eventId: number, enabled: boolean, initial?: Verdict | null) {
  return useQuery({
    queryKey: ["verdict", eventId],
    queryFn: ({ signal }) => apiGet<Verdict>(paths.verdict(eventId), { signal }),
    initialData: initial ?? undefined,
    enabled,
    staleTime: 60 * 1000,
  });
}

export function useMyVote(eventId: number, enabled: boolean) {
  const { user, token } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id, "vote", eventId],
    queryFn: async ({ signal }) => apiGet<MyVote>(paths.myVote(eventId), { signal, token: await token() }),
    enabled: enabled && !!user,
    staleTime: 60 * 1000,
  });
}

export function useSaveVote(eventId: number) {
  const { user, token } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vote: VoteIn) => apiPut<MyVote>(paths.myVote(eventId), vote, { token: await token() }),
    onSuccess: (data) => {
      qc.setQueryData(["me", user?.id, "vote", eventId], data);
      void qc.invalidateQueries({ queryKey: ["verdict", eventId] });
    },
  });
}

export function useOpenVote(initial?: OpenVoteResponse | null) {
  return useQuery({
    queryKey: ["votes", "open"],
    queryFn: ({ signal }) => apiGet<OpenVoteResponse>(paths.openVote(), { signal }),
    initialData: initial ?? undefined,
    staleTime: 5 * 60 * 1000,
  });
}
