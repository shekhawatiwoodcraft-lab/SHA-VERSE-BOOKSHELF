import { PdfValidationError } from "./pdfValidator";

export interface BookAccessInfo {
  bookId: string;
  exists: boolean;
  visibility: "public" | "unlisted" | "private";
  ownerUserId: string | null;
  channelId: string | null;
  bookUrl: string | null;
  verifiedByStore: boolean;
}

export interface PdfAccessAuthorizer {
  getBookAccess(bookId: string, userToken?: string | null): Promise<BookAccessInfo>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

/**
 * Server-side authorizer that checks book visibility & channel ownership in Supabase
 * (`books.channel_id -> channels.user_id`) and never trusts client-supplied user IDs.
 */
export function createSupabaseBookAuthorizer(config: {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseSecretKey?: string;
}): PdfAccessAuthorizer {
  const baseUrl = (config.supabaseUrl || "").replace(/\/+$/, "");
  const anonKey = config.supabaseAnonKey || "";
  const secretKey = config.supabaseSecretKey || "";
  const configured = Boolean(baseUrl && (secretKey || anonKey));

  return {
    async getBookAccess(bookId: string, userToken?: string | null): Promise<BookAccessInfo> {
      const cleanBookId = bookId.trim();
      if (!configured || !isUuid(cleanBookId)) {
        return {
          bookId: cleanBookId,
          exists: false,
          visibility: "public",
          ownerUserId: null,
          channelId: null,
          bookUrl: null,
          verifiedByStore: false,
        };
      }

      const apiKey = secretKey || anonKey;
      const bearer = secretKey || userToken || anonKey;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const resp = await fetch(
          `${baseUrl}/rest/v1/books?id=eq.${encodeURIComponent(cleanBookId)}&select=id,visibility,book_url,channel_id,channels(user_id)&limit=1`,
          {
            headers: {
              apikey: apiKey,
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json",
            },
            signal: controller.signal,
          },
        );

        if (!resp.ok) {
          // If caller sent no/non-owner token against private RLS, `books` may return empty or 401/403
          return {
            bookId: cleanBookId,
            exists: false,
            visibility: "private",
            ownerUserId: null,
            channelId: null,
            bookUrl: null,
            verifiedByStore: resp.status === 401 || resp.status === 403,
          };
        }

        const rows = (await resp.json()) as Array<{
          id: string;
          visibility?: string | null;
          book_url?: string | null;
          channel_id?: string | null;
          channels?: { user_id?: string | null } | Array<{ user_id?: string | null }> | null;
        }>;

        if (!Array.isArray(rows) || rows.length === 0) {
          // If querying without service key, RLS hides private books from non-owners — treat as inaccessible
          return {
            bookId: cleanBookId,
            exists: false,
            visibility: "private",
            ownerUserId: null,
            channelId: null,
            bookUrl: null,
            verifiedByStore: Boolean(secretKey),
          };
        }

        const row = rows[0];
        const ch = Array.isArray(row.channels) ? row.channels[0] : row.channels;
        const visRaw = String(row.visibility || "public").toLowerCase();
        const visibility: "public" | "unlisted" | "private" =
          visRaw === "private" ? "private" : visRaw === "unlisted" ? "unlisted" : "public";

        return {
          bookId: row.id,
          exists: true,
          visibility,
          ownerUserId: ch?.user_id ?? null,
          channelId: row.channel_id ?? null,
          bookUrl: row.book_url ?? null,
          verifiedByStore: true,
        };
      } catch {
        return {
          bookId: cleanBookId,
          exists: false,
          visibility: "public",
          ownerUserId: null,
          channelId: null,
          bookUrl: null,
          verifiedByStore: false,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Enforces mutation ownership on process, reprocess, and cancel actions.
 */
export function assertBookMutationAuthorized(params: {
  access: BookAccessInfo;
  callerUserId: string;
}): void {
  const { access, callerUserId } = params;
  if (!callerUserId) {
    throw new PdfValidationError("Authentication required.", 401, "UNAUTHORIZED");
  }
  if (access.verifiedByStore && !access.exists) {
    throw new PdfValidationError("Book not found or you do not have access to modify it.", 404, "BOOK_NOT_FOUND");
  }
  if (access.ownerUserId && access.ownerUserId !== callerUserId) {
    throw new PdfValidationError(
      "Forbidden: only the book owner can trigger or modify PDF processing.",
      403,
      "FORBIDDEN_NOT_OWNER",
    );
  }
}

/**
 * Enforces read visibility on manifests, chapters, search, status, and signed source URLs.
 */
export function assertBookReadAuthorized(params: {
  access: BookAccessInfo;
  callerUserId?: string | null;
}): void {
  const { access, callerUserId } = params;
  if (access.visibility === "private") {
    if (!callerUserId) {
      throw new PdfValidationError(
        "Authentication required to access this private book.",
        401,
        "UNAUTHORIZED",
      );
    }
    if (access.verifiedByStore && !access.exists) {
      throw new PdfValidationError("Forbidden: you do not have access to this book.", 403, "FORBIDDEN");
    }
    if (access.ownerUserId && access.ownerUserId !== callerUserId) {
      throw new PdfValidationError("Forbidden: private book access denied.", 403, "FORBIDDEN");
    }
  }
}
