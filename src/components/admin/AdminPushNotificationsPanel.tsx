import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Megaphone,
  RefreshCw,
  Send,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import {
  fetchAdminPushHealth,
  sendAdminAnnouncement,
  triggerAdminDispatchQueue,
  type AdminPushHealthResponse,
} from "@/lib/notifications/pushClient";

export function AdminPushNotificationsPanel() {
  const { toast } = useToast();
  const [health, setHealth] = useState<AdminPushHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [processingQueue, setProcessingQueue] = useState(false);

  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [actionUrl, setActionUrl] = useState("/bookshelf");
  const [imageUrl, setImageUrl] = useState("");
  const [category, setCategory] = useState<"announcement" | "admin_status" | "policy" | "promotion">(
    "announcement",
  );
  const [priority, setPriority] = useState<"normal" | "high" | "critical">("high");
  const [broadcasting, setBroadcasting] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    const data = await fetchAdminPushHealth();
    setHealth(data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleProcessQueue = async () => {
    setProcessingQueue(true);
    const res = await triggerAdminDispatchQueue();
    setProcessingQueue(false);
    if (!res.ok) {
      toast({
        title: "Queue Dispatch Failed",
        description: res.error || "Check server SUPABASE_SECRET_KEY configuration.",
        variant: "destructive",
      });
      return;
    }
    toast({
      title: "Queue Processed",
      description: `Processed ${res.processed ?? 0}: sent ${res.sent ?? 0}, retrying ${res.retried ?? 0}, skipped ${res.skipped ?? 0}.`,
    });
    void loadHealth();
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;
    setBroadcasting(true);
    const res = await sendAdminAnnouncement({
      title: title.trim(),
      message: message.trim(),
      actionUrl: actionUrl.trim() || "/bookshelf",
      imageUrl: imageUrl.trim() || "",
      category,
      priority,
    });
    setBroadcasting(false);
    if (!res.ok) {
      toast({
        title: "Broadcast Failed",
        description: res.error || "Could not send announcement.",
        variant: "destructive",
      });
      return;
    }
    setTitle("");
    setMessage("");
    setImageUrl("");
    toast({
      title: "Announcement Queued",
      description: `Queued for ${res.queued ?? 0} users. ${res.note || ""}`,
    });
    void loadHealth();
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">Push Delivery Diagnostics</h2>
            <p className="text-xs text-muted-foreground">
              Honest live readiness for FCM (Android), APNs (iOS), Web Push (PWA), and background queue.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadHealth()}
              disabled={loading}
              className="gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleProcessQueue()}
              disabled={processingQueue}
              className="gap-1.5"
            >
              {processingQueue ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Process Queue
            </Button>
          </div>
        </div>

        {loading && !health ? (
          <div className="py-6 text-center text-xs text-muted-foreground">Checking readiness...</div>
        ) : health ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: "FCM (Android)", ready: health.channels.fcm, optionalViaFcm: false },
                {
                  label: "APNs (iOS Direct)",
                  ready: health.channels.apns,
                  optionalViaFcm: !health.channels.apns && health.channels.fcm,
                },
                { label: "Web Push (VAPID)", ready: health.channels.webpush, optionalViaFcm: false },
                { label: "Queue Secret Key", ready: health.supabaseSecretConfigured, optionalViaFcm: false },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-lg border border-border p-3 bg-muted/20 flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-foreground">{item.label}</span>
                  {item.ready ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Ready
                    </span>
                  ) : item.optionalViaFcm ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Via FCM
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                      <AlertCircle className="w-3.5 h-3.5" />
                      Missing
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-border p-3 text-center">
                <p className="text-lg font-bold text-foreground">{health.stats.activeTokensCount}</p>
                <p className="text-[11px] text-muted-foreground">Registered Devices</p>
              </div>
              <div className="rounded-lg border border-border p-3 text-center">
                <p className="text-lg font-bold text-foreground">{health.stats.queuedCount}</p>
                <p className="text-[11px] text-muted-foreground">Queued / Retrying</p>
              </div>
              <div className="rounded-lg border border-border p-3 text-center">
                <p className="text-lg font-bold text-destructive">{health.stats.failedCount}</p>
                <p className="text-[11px] text-muted-foreground">Failed Jobs</p>
              </div>
            </div>

            {health.missingRequirements.length > 0 && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-semibold">Required setup for closed-app device delivery:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {health.missingRequirements.map((req) => (
                    <li key={req}>{req}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-destructive">
            Could not reach push diagnostics endpoint. Ensure the backend API is running and your account has admin access.
          </p>
        )}
      </Card>

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold flex items-center gap-2 text-foreground">
            <Megaphone className="w-4 h-4 text-primary" />
            Broadcast Official Announcement
          </h2>
          <p className="text-xs text-muted-foreground">
            Queues an official notification to every user account in-app and in the push delivery queue.
          </p>
        </div>

        <form onSubmit={handleBroadcast} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="admin-bc-title" className="text-xs">Title</Label>
              <Input
                id="admin-bc-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Important Sha-Verse Update"
                maxLength={160}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="admin-bc-url" className="text-xs">Open Screen Path</Label>
              <Input
                id="admin-bc-url"
                value={actionUrl}
                onChange={(e) => setActionUrl(e.target.value)}
                placeholder="/bookshelf"
                maxLength={512}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="admin-bc-message" className="text-xs">Message</Label>
            <Textarea
              id="admin-bc-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write a concise announcement for readers and authors..."
              maxLength={500}
              rows={3}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="admin-bc-category" className="text-xs">Category</Label>
              <select
                id="admin-bc-category"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as "announcement" | "admin_status" | "policy" | "promotion")
                }
                className="flex h-10 w-full rounded-md border border-input bg-background px-2.5 text-xs sm:text-sm"
              >
                <option value="announcement">Official Announcement</option>
                <option value="admin_status">App Admin Status</option>
                <option value="policy">Policy / Terms Update</option>
                <option value="promotion">Promotion / Highlight</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="admin-bc-priority" className="text-xs">Priority</Label>
              <select
                id="admin-bc-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as "normal" | "high" | "critical")}
                className="flex h-10 w-full rounded-md border border-input bg-background px-2.5 text-xs sm:text-sm"
              >
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="critical">Critical (Bypasses Quiet Hours)</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="admin-bc-image" className="text-xs">Preview Image URL (optional)</Label>
              <Input
                id="admin-bc-image"
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
          </div>

          <Button type="submit" disabled={broadcasting} className="gap-1.5">
            {broadcasting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Megaphone className="w-4 h-4" />
            )}
            Queue Announcement
          </Button>
        </form>
      </Card>
    </div>
  );
}
