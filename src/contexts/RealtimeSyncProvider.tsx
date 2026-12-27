import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { useAuth } from "@/contexts/AuthContext";
import { useMobile } from "@/contexts/MobileContext";
import { useToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { realtimeManager } from "@/lib/realtime/realtimeManager";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { useAppOwner } from "@/hooks/useAppOwner";
import { attachServiceWorkerPushListeners } from "@/lib/notifications/pushClient";
import { sanitizeNotificationActionUrl } from "@/lib/notifications/rules";

/**
 * Coordinates app-wide real-time synchronization lifecycle:
 * - Binds QueryClient & current authenticated user ID to the central realtimeManager
 * - Bridges network online/offline + Capacitor appStateChange + document visibilitychange
 *   into exponential-backoff reconnect & timestamp checkpoint reconciliation
 * - Maintains shared user-scoped, profile-update, and admin subscriptions without duplicate channels
 * - Routes Service Worker push deep-link messages and shows subtle foreground notification toasts
 */
export const RealtimeSyncProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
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

  // Route push notification click deep links from the PWA service worker
  useEffect(() => {
    return attachServiceWorkerPushListeners({
      onNavigate: (actionUrl) => {
        navigate(sanitizeNotificationActionUrl(actionUrl));
      },
    });
  }, [navigate]);

  // Show a clean foreground toast when a new notification arrives in real time
  useEffect(() => {
    if (!user?.id) return;
    return realtimeManager.onNotificationInserted((record) => {
      const targetUrl = sanitizeNotificationActionUrl(record.action_url || "/dashboard?tab=notifications");
      toast({
        title: record.title,
        description: record.message,
        action: (
          <ToastAction altText="Open notification" onClick={() => navigate(targetUrl)}>
            Open
          </ToastAction>
        ),
      });
    });
  }, [user?.id, navigate, toast]);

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
