import { createContext, useContext } from "react";
import type { Me } from "./api";

export interface StatusInfo {
  instagram: { configured: boolean; graphHost: string; graphVersion: string; igUserId: string | null; expectedUsername: string | null; account: { ig_user_id: string; username: string; last_verified_at: string } | null };
  ai: { configured: boolean; model: string };
  scheduler: { enabled: boolean; timezone: string };
  publicBaseUrl: string;
  mediaPubliclyReachable: boolean;
  brandProvisional: boolean;
  pillars: string[];
}

export const SessionCtx = createContext<{ me: Me; status: StatusInfo | null; refreshStatus: () => void } | null>(null);
export function useSession() {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("No session");
  return s;
}
