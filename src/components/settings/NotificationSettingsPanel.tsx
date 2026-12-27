import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  ExternalLink,
  EyeOff,
  Loader2,
  Moon,
  Send,
  Smartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_PREF_GROUP_META,
  type DevicePushStatusResponse,
  type NotificationPrefGroup,
  type NotificationPreferences,
} from "@/lib/notifications/types";
import {
  enableNativePushIfAvailable,
  enableWebPushForCurrentDevice,
  fetchNotificationPreferences,
  fetchPushConfig,
  getPushClientSupport,
  saveNotificationPreferences,
  sendTestPushNotification,
} from "@/lib/notifications/pushClient";

export function NotificationSettingsPanel() {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  const [deviceCount, setDeviceCount] = useState(0);
  const [config, setConfig] = useState<DevicePushStatusResponse | null>(null);
  const [support, setSupport] = useState(() => getPushClientSupport());
  const [statusMessage, setStatusMessage] = useState<{
    tone: "info" | "success" | "warning";
    text: string;
  } | null>(null);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setSupport(getPushClientSupport());
    const [cfg, prefRes] = await Promise.all([
      fetchPushConfig(),
      fetchNotificationPreferences(),
    ]);
    setConfig(cfg);
    setPrefs(prefRes.preferences);
    setDeviceCount(prefRes.deviceCount);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleEnablePush = async () => {
    setEnablingPush(true);
    setStatusMessage(null);
    try {
      const currentSupport = getPushClientSupport();
      const res = currentSupport.isNative
        ? await enableNativePushIfAvailable((url) => navigate(url))
        : await enableWebPushForCurrentDevice();

      setSupport(getPushClientSupport());
      if (res.ok) {
        setStatusMessage({ tone: "success", text: res.message });
        toast({ title: "Push Notifications Ready", description: res.message });
        const updated = await fetchNotificationPreferences();
        setDeviceCount(updated.deviceCount);
      } else {
        setStatusMessage({ tone: "warning", text: res.message });
        toast({
          title: "Push Setup Notice",
          description: res.message,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not enable push notifications.";
      setStatusMessage({ tone: "warning", text: message });
      toast({ title: "Push Setup Error", description: message, variant: "destructive" });
    } finally {
      setSupport(getPushClientSupport());
      setEnablingPush(false);
    }
  };

  const handleSendTest = async () => {
    setSendingTest(true);
    try {
      const res = await sendTestPushNotification();
      if (res.delivered) {
        setStatusMessage({ tone: "success", text: res.message });
        toast({ title: "Test Notification Sent", description: res.message });
      } else {
        setStatusMessage({ tone: "warning", text: res.message });
        toast({
          title:
            res.status === "not_configured"
              ? "Provider Keys Missing"
              : res.status === "no_devices"
                ? "No Registered Device"
                : "Test Delivery Failed",
          description: res.message,
          variant: res.status === "failed" ? "destructive" : "default",
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send test notification.";
      setStatusMessage({ tone: "warning", text: message });
      toast({ title: "Test Delivery Failed", description: message, variant: "destructive" });
    } finally {
      setSendingTest(false);
    }
  };

  const persistPreferences = async (next: NotificationPreferences) => {
    const previous = prefs;
    setPrefs(next);
    setSaving(true);
    const res = await saveNotificationPreferences(next);
    setSaving(false);
    if (!res.ok) {
      setPrefs(previous);
      toast({
        title: "Could Not Save",
        description: res.error || "Please try again.",
        variant: "destructive",
      });
      return;
    }
    setPrefs(res.preferences);
  };

  const toggleCategoryChannel = (
    key: NotificationPrefGroup,
    channel: "push" | "inApp",
    checked: boolean,
  ) => {
    const next: NotificationPreferences = {
      ...prefs,
      [key]: {
        ...prefs[key],
        [channel]: checked,
      },
    };
    void persistPreferences(next);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8 gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin text-primary" />
        Loading notification preferences...
      </div>
    );
  }

  const anyServerChannelReady = Boolean(
    config?.channels.fcm || config?.channels.apns || config?.channels.webpush,
  );

  return (
    <div className="space-y-6 pt-2" data-testid="notification-settings-panel">
      {/* Device Push Permission Card */}
      <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h3 className="text-sm font-semibold flex items-center gap-2 text-foreground">
              <Smartphone className="w-4 h-4 text-primary shrink-0" />
              This Device ({support.platform.toUpperCase()})
            </h3>
            <p className="text-xs text-muted-foreground">
              Browser / device permission:{" "}
              <span className="font-medium text-foreground capitalize">
                {support.permissionState}
              </span>
              {" · "}
              Active registered devices:{" "}
              <span className="font-medium text-foreground">{deviceCount}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              className="gap-1.5 min-h-[40px]"
              onClick={handleEnablePush}
              disabled={enablingPush}
              data-testid="enable-push-btn"
            >
              {enablingPush ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <BellRing className="w-4 h-4" />
              )}
              {support.permissionState === "granted" && deviceCount > 0
                ? "Refresh Push"
                : "Enable Push"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5 min-h-[40px]"
              onClick={handleSendTest}
              disabled={sendingTest}
              data-testid="send-test-push-btn"
            >
              {sendingTest ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              Test Push
            </Button>
          </div>
        </div>

        {/* Embedded preview iframe notice */}
        {support.isEmbeddedIframe && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Browsers block notification prompts inside embedded preview frames. Open this page in a full browser tab to click <strong>Enable Push → Allow</strong>.
              </span>
            </div>
            {typeof window !== "undefined" && (
              <a
                href={window.location.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open in Full Tab
              </a>
            )}
          </div>
        )}

        {/* Normal browser denied notice (outside iframe) */}
        {!support.isEmbeddedIframe && support.permissionState === "denied" && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Notifications are blocked for this site. Click the <strong>site settings / lock icon</strong> in your browser address bar → set <strong>Notifications</strong> to <strong>Allow</strong>, then reload and tap <strong>Enable Push</strong>.
            </span>
          </div>
        )}

        {/* iOS Add to Home Screen notice */}
        {support.requiresIosHomeScreenInstall && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              On iPhone and iPad, tap <strong>Share → Add to Home Screen</strong> and open Sha-Verse from your Home Screen to receive background push notifications.
            </span>
          </div>
        )}

        {/* Honest server provider readiness banner */}
        {!anyServerChannelReady && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">
                In-app &amp; real-time alerts are active; closed-app push needs server keys.
              </p>
              <p className="opacity-90">
                FCM, APNs, or Web Push (VAPID) credentials are not configured yet on the backend. Add them in your server environment (plus native Firebase/APNs files when building the APK/IPA) to enable real-device delivery when the app is closed.
              </p>
            </div>
          </div>
        )}

        {statusMessage && (
          <div
            role="status"
            className={`rounded-lg border p-3 text-xs flex items-start gap-2 ${
              statusMessage.tone === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                : "border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200"
            }`}
          >
            {statusMessage.tone === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>

      {/* Privacy & Quiet Hours */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl border border-border p-4 flex items-start justify-between gap-3 bg-card">
          <div className="space-y-1">
            <Label htmlFor="notif-hide-preview" className="text-sm font-medium flex items-center gap-1.5">
              <EyeOff className="w-4 h-4 text-primary" />
              Hide lock-screen previews
            </Label>
            <p className="text-xs text-muted-foreground">
              Show a generic message on lock screens for comments, replies, subscribers, and security alerts.
            </p>
          </div>
          <Switch
            id="notif-hide-preview"
            checked={prefs.hide_preview_on_lock_screen}
            onCheckedChange={(checked) =>
              void persistPreferences({ ...prefs, hide_preview_on_lock_screen: checked })
            }
          />
        </div>

        <div className="rounded-xl border border-border p-4 space-y-3 bg-card">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <Label htmlFor="notif-quiet-hours" className="text-sm font-medium flex items-center gap-1.5">
                <Moon className="w-4 h-4 text-primary" />
                Quiet Hours ({prefs.quiet_hours_timezone})
              </Label>
              <p className="text-xs text-muted-foreground">
                Pause non-critical push alerts while keeping critical security/billing alerts active.
              </p>
            </div>
            <Switch
              id="notif-quiet-hours"
              checked={prefs.quiet_hours_enabled}
              onCheckedChange={(checked) =>
                void persistPreferences({ ...prefs, quiet_hours_enabled: checked })
              }
            />
          </div>
          {prefs.quiet_hours_enabled && (
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="space-y-1">
                <Label htmlFor="quiet-start" className="text-[11px] text-muted-foreground">
                  Start
                </Label>
                <Input
                  id="quiet-start"
                  type="time"
                  value={prefs.quiet_hours_start}
                  onChange={(e) =>
                    void persistPreferences({ ...prefs, quiet_hours_start: e.target.value })
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="quiet-end" className="text-[11px] text-muted-foreground">
                  End
                </Label>
                <Input
                  id="quiet-end"
                  type="time"
                  value={prefs.quiet_hours_end}
                  onChange={(e) =>
                    void persistPreferences({ ...prefs, quiet_hours_end: e.target.value })
                  }
                  className="h-9 text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Category Matrix (Separate Push & In-App Toggles) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-sm font-semibold text-foreground">Category Preferences</h3>
          <div className="flex items-center gap-4 text-[11px] font-medium text-muted-foreground">
            <span>Push</span>
            <span>In-App</span>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />}
          </div>
        </div>

        <div className="divide-y divide-border/70 rounded-xl border border-border bg-card overflow-hidden">
          {NOTIFICATION_PREF_GROUP_META.map((item) => {
            const pair = prefs[item.key];
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 space-y-0.5 pr-2">
                  <p className="text-sm font-medium text-foreground">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{item.description}</p>
                </div>
                <div className="flex items-center gap-5 shrink-0">
                  <Switch
                    aria-label={`${item.label} push notifications`}
                    checked={pair.push}
                    onCheckedChange={(checked) =>
                      toggleCategoryChannel(item.key, "push", checked)
                    }
                  />
                  <Switch
                    aria-label={`${item.label} in-app notifications`}
                    checked={pair.inApp}
                    onCheckedChange={(checked) =>
                      toggleCategoryChannel(item.key, "inApp", checked)
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
