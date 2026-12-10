export interface ProfileMenuVisibility {
  showYourChannel: boolean;
  showCreateChannel: boolean;
  showLibraryWorkspace: boolean;
  showAccountSettings: boolean;
  showAdminPanel: boolean;
  showLogout: true;
  showAccountDetails: true;
}

/**
 * Pure visibility policy for the Bookshelf profile dropdown menu.
 *
 * - Signed-in users with a channel see: Your Channel, Settings, Logout, and login account details.
 * - Signed-in users WITHOUT a channel still get the profile menu with:
 *   Create Author Channel, Settings, Logout, and login account details.
 * - Only the App Owner (owner email or admin role) sees: Library Workspace and Admin Panel.
 */
export function getProfileMenuVisibility(
  isAppOwner: boolean,
  hasChannel = true,
): ProfileMenuVisibility {
  const ownerOnly = Boolean(isAppOwner);
  const channelPresent = Boolean(hasChannel);
  return {
    showYourChannel: channelPresent,
    showCreateChannel: !channelPresent,
    showLibraryWorkspace: ownerOnly,
    showAccountSettings: true,
    showAdminPanel: ownerOnly,
    showLogout: true,
    showAccountDetails: true,
  };
}
