import { useQuery } from "@tanstack/react-query";
import { get } from "./api";

export interface Me {
  id: string;
  username: string;
  displayName: string;
}

export function useMe() {
  const q = useQuery({
    queryKey: ["me"],
    queryFn: () => get<{ user: Me | null; registrationCodeRequired: boolean }>("/api/auth/me"),
    staleTime: 60_000,
  });
  return { me: q.data?.user ?? null, registrationCodeRequired: q.data?.registrationCodeRequired ?? false, loading: q.isLoading };
}
