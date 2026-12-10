import test from "node:test";
import assert from "node:assert/strict";
import {
  clearUserLocalAccountData,
  deleteCurrentUserAccount,
  isDeleteConfirmationValid,
  type DeleteAccountAdapter,
} from "./deleteAccountCore";
import { getUserThemeStorageKey } from "@/lib/theme/appThemes";

function createAdapter(overrides: Partial<DeleteAccountAdapter> = {}): {
  adapter: DeleteAccountAdapter;
  events: string[];
} {
  const events: string[] = [];
  const adapter: DeleteAccountAdapter = {
    userId: "user-abc-123",
    confirmationText: "DELETE",
    getAccessToken: async () => "jwt-token",
    tryServerDelete: async () => {
      events.push("server");
      return { ok: false, status: 501 };
    },
    tryEdgeFunctionDelete: async () => {
      events.push("edge");
      return { ok: false, error: new Error("Edge unavailable") };
    },
    precleanUserOwnedRecords: async () => {
      events.push("preclean");
    },
    tryRpcDeleteUserAccount: async () => {
      events.push("rpc");
      return { error: null };
    },
    anonymizeAndDeactivateFallback: async () => {
      events.push("fallback");
      return { error: null };
    },
    clearLocalData: () => {
      events.push("clearLocal");
    },
    ...overrides,
  };
  return { adapter, events };
}

test("isDeleteConfirmationValid accepts DELETE regardless of whitespace or casing", () => {
  assert.equal(isDeleteConfirmationValid("DELETE"), true);
  assert.equal(isDeleteConfirmationValid("  delete "), true);
  assert.equal(isDeleteConfirmationValid("DEL"), false);
  assert.equal(isDeleteConfirmationValid(""), false);
});

test("deleteCurrentUserAccount rejects invalid confirmation text before calling backends", async () => {
  const { adapter, events } = createAdapter({ confirmationText: "NOPE" });
  await assert.rejects(() => deleteCurrentUserAccount(adapter), /type DELETE/i);
  assert.deepEqual(events, []);
});

test("deleteCurrentUserAccount prefers server_admin when available", async () => {
  const { adapter, events } = createAdapter({
    tryServerDelete: async () => {
      events.push("server");
      return { ok: true, status: 200 };
    },
  });
  const res = await deleteCurrentUserAccount(adapter);
  assert.equal(res.status, "deleted");
  assert.equal(res.method, "server_admin");
  assert.deepEqual(events, ["server", "clearLocal"]);
});

test("deleteCurrentUserAccount falls back to edge function before RPC", async () => {
  const { adapter, events } = createAdapter({
    tryEdgeFunctionDelete: async () => {
      events.push("edge");
      return { ok: true };
    },
  });
  const res = await deleteCurrentUserAccount(adapter);
  assert.equal(res.status, "deleted");
  assert.equal(res.method, "edge_function");
  assert.deepEqual(events, ["server", "edge", "clearLocal"]);
});

test("deleteCurrentUserAccount pre-cleans user-owned records before delete_user_account RPC", async () => {
  const { adapter, events } = createAdapter();
  const res = await deleteCurrentUserAccount(adapter);
  assert.equal(res.status, "deleted");
  assert.equal(res.method, "rpc");
  assert.deepEqual(events, ["server", "edge", "preclean", "rpc", "clearLocal"]);
});

test("deleteCurrentUserAccount falls back to anonymize + deactivate when remote RPC hits stale schema relation error", async () => {
  const { adapter, events } = createAdapter({
    tryRpcDeleteUserAccount: async () => {
      events.push("rpc");
      return {
        error: {
          code: "42P01",
          message: 'relation "public.page_posts" does not exist',
        },
      };
    },
  });
  const res = await deleteCurrentUserAccount(adapter);
  assert.equal(res.status, "wiped_and_deactivated");
  assert.equal(res.method, "client_cleanup");
  assert.deepEqual(events, ["server", "edge", "preclean", "rpc", "fallback", "clearLocal"]);
});

test("clearUserLocalAccountData clears the user theme preference key", () => {
  const removed: string[] = [];
  clearUserLocalAccountData("uid-42", {
    removeItem: (key: string) => {
      removed.push(key);
    },
  });
  assert.ok(removed.includes(getUserThemeStorageKey("uid-42")));
});
