import test from "node:test";
import assert from "node:assert/strict";
import { APP_OWNER_EMAIL } from "../../bookshelf/lib/uploadAccess";
import {
  canAssignRoleTransition,
  filterAdminUsers,
  getRoleDisplayLabel,
  isRootOwnerAccount,
  isValidRoleAssignmentEmail,
  normalizeRoleEmail,
  resolvePrimaryRole,
  summarizeRoleCounts,
  type AdminManagedUser,
} from "./adminRoleAccess";

const SAMPLE_USERS: AdminManagedUser[] = [
  {
    user_id: "owner-1",
    username: "shashaaiteam",
    display_name: "Sha-Verse Owner",
    email: APP_OWNER_EMAIL,
    avatar_url: null,
    provider: "google",
    is_deactivated: false,
    created_at: "2026-01-01T00:00:00Z",
    is_root_owner: true,
    roles: ["admin"],
  },
  {
    user_id: "admin-2",
    username: "arjun_admin",
    display_name: "Arjun Verma",
    email: "arjun@example.com",
    avatar_url: null,
    provider: "email",
    is_deactivated: false,
    created_at: "2026-02-01T00:00:00Z",
    roles: ["admin"],
  },
  {
    user_id: "mod-1",
    username: "sana_mod",
    display_name: "Sana Khan",
    email: "sana@example.com",
    avatar_url: null,
    provider: "google",
    is_deactivated: false,
    created_at: "2026-03-01T00:00:00Z",
    roles: ["moderator"],
  },
  {
    user_id: "user-1",
    username: "reader_rahul",
    display_name: "Rahul Sharma",
    email: "rahul@example.com",
    avatar_url: null,
    provider: "email",
    is_deactivated: false,
    created_at: "2026-04-01T00:00:00Z",
    roles: ["user"],
  },
];

test("normalizeRoleEmail and isValidRoleAssignmentEmail validate addresses cleanly", () => {
  assert.equal(normalizeRoleEmail("  TeamMember@Gmail.COM "), "teammember@gmail.com");
  assert.equal(isValidRoleAssignmentEmail("teammember@gmail.com"), true);
  assert.equal(isValidRoleAssignmentEmail("bad-email"), false);
  assert.equal(isValidRoleAssignmentEmail("missing@domain"), false);
  assert.equal(isValidRoleAssignmentEmail(""), false);
});

test("isRootOwnerAccount and resolvePrimaryRole always prioritize root owner and admin", () => {
  assert.equal(isRootOwnerAccount({ email: "ShashaAITeam@gmail.com" }), true);
  assert.equal(isRootOwnerAccount({ email: "other@gmail.com", isRootOwner: false }), false);
  assert.equal(
    resolvePrimaryRole({ roles: ["user"], email: APP_OWNER_EMAIL }),
    "admin",
  );
  assert.equal(resolvePrimaryRole({ roles: ["moderator", "admin"] }), "admin");
  assert.equal(resolvePrimaryRole({ roles: ["moderator"] }), "moderator");
  assert.equal(resolvePrimaryRole({ roles: [] }), "user");
});

test("canAssignRoleTransition protects root owner and blocks self-demotion while allowing delegating admin to anyone else", () => {
  // Root owner cannot be demoted
  const demoteRoot = canAssignRoleTransition({
    actorUserId: "admin-2",
    targetUserId: "owner-1",
    targetEmail: APP_OWNER_EMAIL,
    targetIsRootOwner: true,
    nextRole: "user",
  });
  assert.equal(demoteRoot.allowed, false);

  // Admin cannot demote themselves
  const selfDemote = canAssignRoleTransition({
    actorUserId: "admin-2",
    targetUserId: "admin-2",
    targetEmail: "arjun@example.com",
    nextRole: "moderator",
  });
  assert.equal(selfDemote.allowed, false);

  // Admin CAN promote any standard user to App Admin
  const promoteUser = canAssignRoleTransition({
    actorUserId: "owner-1",
    targetUserId: "user-1",
    targetEmail: "rahul@example.com",
    nextRole: "admin",
  });
  assert.equal(promoteUser.allowed, true);

  // Delegated App Admin CAN promote another user or revoke a non-owner admin
  const delegatedPromote = canAssignRoleTransition({
    actorUserId: "admin-2",
    targetUserId: "user-1",
    targetEmail: "rahul@example.com",
    nextRole: "admin",
  });
  assert.equal(delegatedPromote.allowed, true);

  const revokeOtherAdmin = canAssignRoleTransition({
    actorUserId: "owner-1",
    targetUserId: "admin-2",
    targetEmail: "arjun@example.com",
    nextRole: "user",
  });
  assert.equal(revokeOtherAdmin.allowed, true);
});

test("filterAdminUsers searches across email, display name, username, and role filter", () => {
  assert.equal(filterAdminUsers(SAMPLE_USERS, "rahul@example.com").length, 1);
  assert.equal(filterAdminUsers(SAMPLE_USERS, "sana_mod").length, 1);
  assert.equal(filterAdminUsers(SAMPLE_USERS, "", "admin").length, 2);
  assert.equal(filterAdminUsers(SAMPLE_USERS, "", "moderator").length, 1);
  assert.equal(filterAdminUsers(SAMPLE_USERS, "", "user").length, 1);

  assert.equal(
    getRoleDisplayLabel({ roles: ["admin"], email: APP_OWNER_EMAIL }),
    "Root Owner",
  );
  assert.equal(
    getRoleDisplayLabel({ roles: ["admin"], email: "arjun@example.com" }),
    "App Admin",
  );
});

test("summarizeRoleCounts computes accurate role breakdown", () => {
  assert.deepEqual(summarizeRoleCounts(SAMPLE_USERS), {
    total: 4,
    admins: 2,
    moderators: 1,
    standardUsers: 1,
  });
});
