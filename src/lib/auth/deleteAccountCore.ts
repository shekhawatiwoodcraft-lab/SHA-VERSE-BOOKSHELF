import { getUserThemeStorageKey } from "@/lib/theme/appThemes";

const DEVICE_TOKEN_STORAGE_KEY = "sha_verse_device_token";

export type AccountDeletionMethod =
  | "server_admin"
  | "edge_function"
  | "rpc"
  | "client_cleanup";

export interface AccountDeletionResult {
  status: "deleted" | "wiped_and_deactivated";
  method: AccountDeletionMethod;
  message: string;
}

export function isDeleteConfirmationValid(confirmationText: string): boolean {
  return confirmationText.trim().toUpperCase() === "DELETE";
}

export function clearUserLocalAccountData(
  userId: string,
  storage?: Pick<Storage, "removeItem"> | null,
): void {
  const targetStorage =
    storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!targetStorage) return;
  try {
    targetStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    targetStorage.removeItem(getUserThemeStorageKey(userId));
  } catch {
    // Ignore storage removal errors
  }
}

export interface DeleteAccountAdapter {
  userId: string;
  confirmationText: string;
  getAccessToken: () => Promise<string | null>;
  tryServerDelete: (accessToken: string | null) => Promise<{ ok: boolean; status: number }>;
  tryEdgeFunctionDelete: (accessToken: string | null) => Promise<{ ok: boolean; error?: unknown }>;
  precleanUserOwnedRecords: (userId: string) => Promise<void>;
  tryRpcDeleteUserAccount: (userId: string) => Promise<{ error: unknown | null }>;
  anonymizeAndDeactivateFallback: (userId: string) => Promise<{ error: unknown | null }>;
  clearLocalData: (userId: string) => void;
}

function getErrorCodeAndMessage(err: unknown): { code: string; message: string } {
  if (!err || typeof err !== "object") {
    return { code: "", message: String(err || "") };
  }
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  return {
    code: typeof obj.code === "string" ? obj.code.toUpperCase() : "",
    message:
      typeof obj.message === "string"
        ? obj.message
        : typeof obj.details === "string"
          ? obj.details
          : String(err),
  };
}

function isRecoverableBackendSchemaError(err: unknown): boolean {
  const { code, message } = getErrorCodeAndMessage(err);
  if (["42P01", "42883", "PGRST202", "PGRST205", "23503", "42501"].includes(code)) {
    return true;
  }
  return /does not exist|could not find the function|foreign key|violates|permission denied/i.test(
    message,
  );
}

export async function deleteCurrentUserAccount(
  adapter: DeleteAccountAdapter,
): Promise<AccountDeletionResult> {
  if (!adapter.userId) {
    throw new Error("You must be signed in to delete your account.");
  }

  if (!isDeleteConfirmationValid(adapter.confirmationText)) {
    throw new Error("Please type DELETE to confirm permanent account deletion.");
  }

  const accessToken = await adapter.getAccessToken();

  // 1) Preferred path: Server admin route (deletes storage + DB + Auth user atomically).
  try {
    const serverRes = await adapter.tryServerDelete(accessToken);
    if (serverRes.ok) {
      adapter.clearLocalData(adapter.userId);
      return {
        status: "deleted",
        method: "server_admin",
        message: "Your account and all personal records have been permanently deleted.",
      };
    }
  } catch {
    // Fall through to Edge Function & RLS-safe cleanup
  }

  // 2) Second path: Supabase Edge Function (`delete-account`).
  try {
    const edgeRes = await adapter.tryEdgeFunctionDelete(accessToken);
    if (edgeRes.ok) {
      adapter.clearLocalData(adapter.userId);
      return {
        status: "deleted",
        method: "edge_function",
        message: "Your account and all personal records have been permanently deleted.",
      };
    }
  } catch {
    // Fall through to direct client pre-clean + RPC
  }

  // 3) Third path: Clean user-owned child rows & storage under RLS first so
  // cascade triggers (e.g. channel_analytics) cannot fail inside `delete_user_account`.
  await adapter.precleanUserOwnedRecords(adapter.userId);

  const rpcRes = await adapter.tryRpcDeleteUserAccount(adapter.userId);
  if (!rpcRes.error) {
    adapter.clearLocalData(adapter.userId);
    return {
      status: "deleted",
      method: "rpc",
      message: "Your account and all personal records have been permanently deleted.",
    };
  }

  // 4) Final resilient path: When remote SQL `delete_user_account` references stale/unmigrated
  // community tables or FK constraints, anonymize profile & deactivate via live RPC so all
  // user data is wiped and the session closes cleanly instead of stranding the user.
  if (isRecoverableBackendSchemaError(rpcRes.error)) {
    const fallbackRes = await adapter.anonymizeAndDeactivateFallback(adapter.userId);
    if (!fallbackRes.error) {
      adapter.clearLocalData(adapter.userId);
      return {
        status: "wiped_and_deactivated",
        method: "client_cleanup",
        message:
          "Your personal profile, books, and active sessions have been erased and your account has been permanently deactivated.",
      };
    }
  }

  const { message } = getErrorCodeAndMessage(rpcRes.error);
  throw new Error(message || "Could not complete account deletion. Please try again.");
}
