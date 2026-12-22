"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/AuthProvider";

import { apiGet, apiPost, paths } from "../api/client";
import type { LapIn, LapSaved, MyLap, TimeTrialBoards } from "../api/types";

export function useBoards(circuitId: string, initial?: TimeTrialBoards | null) {
  return useQuery({
    queryKey: ["game", "boards", circuitId],
    queryFn: ({ signal }) => apiGet<TimeTrialBoards>(paths.gameBoards(circuitId), { signal }),
    initialData: initial ?? undefined,
    staleTime: 60 * 1000,
  });
}

export function useMyLaps() {
  const { user, token } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id, "laps"],
    queryFn: async ({ signal }) => apiGet<MyLap[]>(paths.myLaps(), { signal, token: await token() }),
    enabled: !!user,
    staleTime: 60 * 1000,
  });
}

export function useSaveLap(circuitId: string) {
  const { user, token } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lap: LapIn) => apiPost<LapSaved>(paths.myLaps(), lap, { token: await token() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["game", "boards", circuitId] });
      void qc.invalidateQueries({ queryKey: ["me", user?.id, "laps"] });
    },
  });
}
