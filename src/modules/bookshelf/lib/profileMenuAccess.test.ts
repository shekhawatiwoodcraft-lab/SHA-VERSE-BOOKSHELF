import { describe, it, expect } from 'vitest';
import { getProfileMenuVisibility } from './profileMenuAccess';

describe('getProfileMenuVisibility', () => {
  it('shows Your Channel, Logout, and Account Details for regular users with a channel', () => {
    expect(getProfileMenuVisibility(false)).toEqual({
      showYourChannel: true,
      showCreateChannel: false,
      showLibraryWorkspace: false,
      showAccountSettings: false,
      showAdminPanel: false,
      showLogout: true,
      showAccountDetails: true,
    });
  });

  it('shows Create Author Channel, Logout, and Account Details for newly logged-in users without a channel', () => {
    expect(getProfileMenuVisibility(false, false)).toEqual({
      showYourChannel: false,
      showCreateChannel: true,
      showLibraryWorkspace: false,
      showAccountSettings: false,
      showAdminPanel: false,
      showLogout: true,
      showAccountDetails: true,
    });
  });

  it('shows Library Workspace, Account & Settings, and Admin Panel only to the app owner', () => {
    expect(getProfileMenuVisibility(true)).toEqual({
      showYourChannel: true,
      showCreateChannel: false,
      showLibraryWorkspace: true,
      showAccountSettings: true,
      showAdminPanel: true,
      showLogout: true,
      showAccountDetails: true,
    });
  });
});
