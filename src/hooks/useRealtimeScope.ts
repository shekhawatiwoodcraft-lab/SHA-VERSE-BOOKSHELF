import { useEffect, useMemo } from "react";
import { realtimeManager } from "@/lib/realtime/realtimeManager";

/**
 * Registers one or more shared ref-counted Supabase Realtime scopes on the centralized
 * realtimeManager. Multiple components requesting the same scope share a single channel
 * instead of opening duplicate subscriptions.
 */
export function useRealtimeScope(scopes: Array<string | null | undefined | false>) {
  const normalizedKey = useMemo(() => {
    const valid = Array.from(
      new Set(scopes.filter((s): s is string => typeof s === "string" && s.length > 0)),
    ).sort();
    return valid.join("|");
  }, [scopes]);

  useEffect(() => {
    if (!normalizedKey) return;
    const keys = normalizedKey.split("|").filter(Boolean);
    const releases = keys.map((key) => realtimeManager.acquireScope(key));
    return () => {
      for (const release of releases) {
        release();
      }
    };
  }, [normalizedKey]);
}
