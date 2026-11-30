/**
 * APP LOGO STATUS RING & USER-SIDE PROMOTE PLUS VISIBILITY
 *
 * Set `USER_SIDE_PROMOTE_PLUS_HIDDEN` to `true` to hide the `+` badge and
 * "Promote on Sha-Verse" entry on the app logo for non-owner users while
 * keeping the owner's status upload button and all active status-ring logic
 * completely intact. Flipping this flag to `false` restores the user-side `+`
 * button without deleting any underlying code.
 */
export const USER_SIDE_PROMOTE_PLUS_HIDDEN = true;

export function shouldShowAppLogoPlus(params: {
  showPlus: boolean;
  isAppOwner: boolean;
  userPlusHidden?: boolean;
}): boolean {
  const {
    showPlus,
    isAppOwner,
    userPlusHidden = USER_SIDE_PROMOTE_PLUS_HIDDEN,
  } = params;
  if (!showPlus) return false;
  if (isAppOwner) return true;
  return !userPlusHidden;
}

export type AppLogoRingMode = "status" | "profile-idle";

export function getAppLogoRingMode(hasActive: boolean): AppLogoRingMode {
  return hasActive ? "status" : "profile-idle";
}
