import crypto from "crypto";
import type { Express, Request, Response } from "express";
import {
  ANON_DEVICE_COOKIE_NAME,
  ANON_DEVICE_HEADER_NAME,
  buildAnonDeviceSetCookie,
  buildClearAnonDeviceCookie,
  isTrustedMutationRequest,
  isValidUuid,
  parseCookieHeader,
  signDeviceUuid,
  verifySignedDeviceToken,
} from "./deviceIdentity";

export interface StrictAuthResult {
  authenticated: boolean;
  userId?: string;
  token?: string;
  error?: string;
}

export interface StatusViewsBackendExecutor {
  recordStatusView(params: {
    statusId: string;
    userId: string | null;
    userToken: string | null;
    anonymousDeviceId: string | null;
  }): Promise<{
    httpStatus: number;
    body: {
      success: boolean;
      counted: boolean;
      status_id: string;
      total_views: number;
      identity_type?: "authenticated" | "anonymous";
      message?: string;
      error?: string;
      code?: string;
    };
  }>;

  getViewedStatusIds(params: {
    userId: string | null;
    userToken: string | null;
    anonymousDeviceId: string | null;
  }): Promise<string[]>;

  reconcileAnonymousViews(params: {
    userId: string;
    userToken: string;
    anonymousDeviceId: string;
  }): Promise<number>;

  getAuthoritativeStatusViews(params: {
    statusId: string;
  }): Promise<{ found: boolean; total_views: number }>;
}

export interface StatusViewsRouteDeps {
  verifyStrictAuth(req: Request): Promise<StrictAuthResult>;
  checkRateLimit(key: string, maxReq?: number): boolean;
  deviceSigningSecret: string;
  getAllowedOrigins(): Set<string>;
  executor: StatusViewsBackendExecutor;
}

function isSecureRequest(req: Request): boolean {
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim() === "https";
  }
  const origin = String(req.headers.origin || "").toLowerCase();
  if (origin.startsWith("https://") || origin.startsWith("capacitor://")) {
    return true;
  }
  if (origin.startsWith("http://")) {
    return false;
  }
  return Boolean(req.secure);
}

function resolveAnonymousDevice(
  req: Request,
  res: Response,
  secret: string,
  mintIfMissing: boolean,
): { ok: true; deviceUuid: string | null; signedToken?: string; newlyMinted?: boolean } | { ok: false; error: string } {
  const isSecure = isSecureRequest(req);
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawCookie = typeof cookies[ANON_DEVICE_COOKIE_NAME] === "string" ? cookies[ANON_DEVICE_COOKIE_NAME].trim() : "";
  const rawHeaderVal = req.headers[ANON_DEVICE_HEADER_NAME];
  const rawHeader = typeof rawHeaderVal === "string" ? rawHeaderVal.trim() : "";

  if (rawCookie) {
    const verifiedCookie = verifySignedDeviceToken(rawCookie, secret);
    if (verifiedCookie.valid && verifiedCookie.deviceUuid) {
      res.setHeader("X-SV-Device-Token", rawCookie);
      return { ok: true, deviceUuid: verifiedCookie.deviceUuid, signedToken: rawCookie };
    }
    res.append("Set-Cookie", buildClearAnonDeviceCookie({ isSecure }));
    return { ok: false, error: "Invalid anonymous device identifier" };
  }

  if (rawHeader) {
    const verifiedHeader = verifySignedDeviceToken(rawHeader, secret);
    if (!verifiedHeader.valid || !verifiedHeader.deviceUuid) {
      return { ok: false, error: "Invalid anonymous device identifier" };
    }
    // Re-sync cookie whenever browser blocked or dropped prior Set-Cookie and sent header fallback
    res.append("Set-Cookie", buildAnonDeviceSetCookie(rawHeader, { isSecure }));
    res.setHeader("X-SV-Device-Token", rawHeader);
    return { ok: true, deviceUuid: verifiedHeader.deviceUuid, signedToken: rawHeader };
  }

  if (!mintIfMissing) {
    return { ok: true, deviceUuid: null };
  }

  const freshUuid = crypto.randomUUID();
  const signedToken = signDeviceUuid(freshUuid, secret);
  res.append("Set-Cookie", buildAnonDeviceSetCookie(signedToken, { isSecure }));
  res.setHeader("X-SV-Device-Token", signedToken);
  return { ok: true, deviceUuid: freshUuid, signedToken, newlyMinted: true };
}

export function registerStatusViewRoutes(app: Express, deps: StatusViewsRouteDeps) {
  const verifyCsrf = (req: Request): boolean =>
    isTrustedMutationRequest({
      originHeader: typeof req.headers.origin === "string" ? req.headers.origin : null,
      hostHeader: typeof req.headers.host === "string" ? req.headers.host : null,
      forwardedHostHeader:
        typeof req.headers["x-forwarded-host"] === "string"
          ? req.headers["x-forwarded-host"]
          : null,
      requestedWithHeader:
        typeof req.headers["x-requested-with"] === "string"
          ? req.headers["x-requested-with"]
          : null,
      allowedOrigins: deps.getAllowedOrigins(),
    });

  // GET /api/statuses/viewed -> authoritative viewed status IDs for current user OR anonymous device
  app.get("/api/statuses/viewed", async (req: Request, res: Response) => {
    try {
      const auth = await deps.verifyStrictAuth(req);
      if (auth.error) {
        return res.status(401).json({ success: false, error: auth.error });
      }

      const device = resolveAnonymousDevice(req, res, deps.deviceSigningSecret, !auth.authenticated);
      if (!device.ok) {
        return res.status(400).json({ success: false, error: device.error });
      }

      const rateKey = auth.authenticated
        ? `status-read:u:${auth.userId}`
        : `status-read:d:${device.deviceUuid || req.ip || "anon"}`;
      if (!deps.checkRateLimit(rateKey, 120)) {
        return res.status(429).json({ success: false, error: "Too many requests" });
      }

      const viewedIds = await deps.executor.getViewedStatusIds({
        userId: auth.userId ?? null,
        userToken: auth.token ?? null,
        anonymousDeviceId: device.deviceUuid,
      });

      return res.json({
        success: true,
        identityType: auth.authenticated ? "authenticated" : "anonymous",
        viewedIds,
        deviceToken: !auth.authenticated ? device.signedToken ?? null : null,
      });
    } catch (err) {
      console.error("[StatusViews] GET /api/statuses/viewed failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({ success: false, error: "Failed to load status views" });
    }
  });

  // POST /api/statuses/reconcile-device -> safely merges prior anonymous device views on login
  app.post("/api/statuses/reconcile-device", async (req: Request, res: Response) => {
    if (!verifyCsrf(req)) {
      return res.status(403).json({ success: false, error: "Forbidden request origin" });
    }

    try {
      const auth = await deps.verifyStrictAuth(req);
      if (!auth.authenticated || !auth.userId || !auth.token) {
        return res.status(401).json({ success: false, error: auth.error || "Authentication required" });
      }

      if (!deps.checkRateLimit(`status-reconcile:${auth.userId}`, 30)) {
        return res.status(429).json({ success: false, error: "Too many reconciliation requests" });
      }

      const device = resolveAnonymousDevice(req, res, deps.deviceSigningSecret, false);
      if (!device.ok) {
        return res.status(400).json({ success: false, error: device.error });
      }

      if (!device.deviceUuid) {
        return res.json({ success: true, reconciledCount: 0 });
      }

      const reconciledCount = await deps.executor.reconcileAnonymousViews({
        userId: auth.userId,
        userToken: auth.token,
        anonymousDeviceId: device.deviceUuid,
      });

      console.info(
        JSON.stringify({
          event: "status_views_reconciled",
          userId: auth.userId,
          reconciledCount,
        }),
      );

      return res.json({ success: true, reconciledCount });
    } catch (err) {
      console.error("[StatusViews] Reconcile failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({ success: false, error: "Failed to reconcile device views" });
    }
  });

  // POST /api/statuses/:statusId/view -> atomic unique view registration
  app.post("/api/statuses/:statusId/view", async (req: Request, res: Response) => {
    if (!verifyCsrf(req)) {
      return res.status(403).json({ success: false, error: "Forbidden request origin" });
    }

    const statusId = String(req.params.statusId || "").trim();
    if (!isValidUuid(statusId)) {
      return res.status(400).json({
        success: false,
        counted: false,
        status_id: statusId,
        error: "Invalid status ID format",
      });
    }

    try {
      const auth = await deps.verifyStrictAuth(req);
      if (auth.error) {
        return res.status(401).json({
          success: false,
          counted: false,
          status_id: statusId,
          error: auth.error,
        });
      }

      const device = resolveAnonymousDevice(
        req,
        res,
        deps.deviceSigningSecret,
        !auth.authenticated,
      );
      if (!device.ok) {
        return res.status(400).json({
          success: false,
          counted: false,
          status_id: statusId,
          error: device.error,
        });
      }

      const rateKey = auth.authenticated
        ? `status-view:u:${auth.userId}`
        : `status-view:d:${device.deviceUuid || req.ip || "anon"}`;
      if (!deps.checkRateLimit(rateKey, 60)) {
        return res.status(429).json({
          success: false,
          counted: false,
          status_id: statusId,
          error: "Too many view requests. Please slow down.",
        });
      }

      const result = await deps.executor.recordStatusView({
        statusId,
        userId: auth.userId ?? null,
        userToken: auth.token ?? null,
        anonymousDeviceId: device.deviceUuid,
      });

      if (result.httpStatus === 200 && result.body.success) {
        console.info(
          JSON.stringify({
            event: "status_view_processed",
            status_id: statusId,
            identity_type: result.body.identity_type,
            counted: result.body.counted,
            total_views: result.body.total_views,
          }),
        );
      }

      return res.status(result.httpStatus).json({
        ...result.body,
        ...(device.signedToken && !auth.authenticated ? { deviceToken: device.signedToken } : {}),
      });
    } catch (err) {
      console.error("[StatusViews] POST /api/statuses/:statusId/view failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({
        success: false,
        counted: false,
        status_id: statusId,
        error: "Failed to record status view",
      });
    }
  });

  // GET /api/statuses/:statusId/views -> authoritative total view count lookup
  app.get("/api/statuses/:statusId/views", async (req: Request, res: Response) => {
    const statusId = String(req.params.statusId || "").trim();
    if (!isValidUuid(statusId)) {
      return res.status(400).json({ success: false, error: "Invalid status ID format" });
    }
    const rateKey = `status-count:${req.ip || "local"}`;
    if (!deps.checkRateLimit(rateKey, 120)) {
      return res.status(429).json({ success: false, error: "Too many requests" });
    }

    try {
      const info = await deps.executor.getAuthoritativeStatusViews({ statusId });
      if (!info.found) {
        return res.status(404).json({ success: false, status_id: statusId, error: "Status not found" });
      }
      return res.json({
        success: true,
        status_id: statusId,
        total_views: info.total_views,
      });
    } catch (err) {
      console.error("[StatusViews] GET /api/statuses/:statusId/views failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({ success: false, error: "Failed to fetch status views" });
    }
  });
}
