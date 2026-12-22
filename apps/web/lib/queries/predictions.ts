"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/AuthProvider";

import { apiGet, apiPut, paths } from "../api/client";
import type { Leaderboard, MyPredictions, OpenResponse, Player, Prediction, PredictionIn } from "../api/types";

export function useOpenRace(initial?: OpenResponse | null) {
  return useQuery({
    queryKey: ["predictions", "open"],
    queryFn: ({ signal }) => apiGet<OpenResponse>(paths.predictionsOpen(), { signal }),
    initialData: initial ?? undefined,
    staleTime: 60 * 1000,
  });
}

export function useLeaderboard(season: number, initial?: Leaderboard | null) {
  return useQuery({
    queryKey: ["predictions", "leaderboard", season],
    queryFn: ({ signal }) => apiGet<Leaderboard>(paths.leaderboard(season), { signal }),
    initialData: initial && initial.season === season ? initial : undefined,
    staleTime: 5 * 60 * 1000,
  });
}

export function usePlayer() {
  const { user, token } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id, "player"],
    queryFn: async ({ signal }) => apiGet<Player>(paths.player(), { signal, token: await token() }),
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
  });
}

export function useSetPlayer() {
  const { user, token } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (nickname: string) => apiPut<Player>(paths.player(), { nickname }, { token: await token() }),
    onSuccess: (data) => {
      qc.setQueryData(["me", user?.id, "player"], data);
      void qc.invalidateQueries({ queryKey: ["predictions", "leaderboard"] });
    },
  });
}

export function useMyPredictions(season: number) {
  const { user, token } = useAuth();
  return useQuery({
    queryKey: ["me", user?.id, "predictions", season],
    queryFn: async ({ signal }) => apiGet<MyPredictions>(paths.myPredictions(season), { signal, token: await token() }),
    enabled: !!user,
    staleTime: 60 * 1000,
  });
}

export function useSavePrediction(eventId: number, season: number) {
  const { user, token } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (pick: PredictionIn) =>
      apiPut<Prediction>(paths.myPrediction(eventId), pick, { token: await token() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["me", user?.id, "predictions", season] }),
  });
}
