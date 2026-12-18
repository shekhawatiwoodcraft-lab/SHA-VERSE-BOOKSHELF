import React, { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { useAuth } from "@/contexts/AuthContext";
import { useMobile } from "@/contexts/MobileContext";
import { realtimeManager } from "@/lib/realtime/realtimeManager";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { useAppOwner } from "@/hooks/useAppOwner";

/**
 * Coordinates app-wide real-time synchronization lifecycle:
 * - Binds QueryClient & current authenticated user ID to the central realtimeManager
 * - Bridges network online/offline + Capacitor appStateChange + document visibilitychange
 *   into exponential-backoff reconnect & timestamp checkpoint reconciliation
 * - Maintains shared user-scoped, profile-update, and admin subscriptions without duplicate channels
 */
export const RealtimeSyncProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const queryClient = useQueryClient();
  const { user, session } = useAuth();
  const { isOnline } = useMobile();
  const { isAppOwner } = useAppOwner();

  useEffect(() => {
    realtimeManager.bindQueryClient(queryClient);
  }, [queryClient]);

  useEffect(() => {
    realtimeManager.setCurrentUserId(user?.id ?? null);
  }, [user?.id]);

  useEffect(() => {
    realtimeManager.handleNetworkChange(isOnline);
  }, [isOnline]);

  useEffect(() => {
    if (session?.access_token) {
      realtimeManager.handleAuthTokenRefresh();
    }
  }, [session?.access_token]);

  // Foreground resume & browser visibility reconciliation
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        realtimeManager.handleForegroundResume();
      }
    };

    const onWindowOnline = () => {
      realtimeManager.handleNetworkChange(true);
    };

    const onWindowOffline = () => {
      realtimeManager.handleNetworkChange(false);
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onWindowOnline);
    window.addEventListener("offline", onWindowOffline);

    let capAppHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) {
          realtimeManager.handleForegroundResume();
        }
      }).then((handle) => {
        capAppHandle = handle;
      });
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onWindowOnline);
      window.removeEventListener("offline", onWindowOffline);
      if (capAppHandle) {
        void capAppHandle.remove();
      }
    };
  }, []);

  // Keep signed-in user notifications, saved books, verification status, and admin alerts live
  useRealtimeScope([
    user?.id ? `user:${user.id}` : null,
    user?.id && isAppOwner ? "admin" : null,
  ]);

  return <>{children}</>;
};
