export interface NativeGoogleLoginRequest {
  provider: "google";
  options: Record<string, never>;
}

/**
 * Build the login payload for @capgo/capacitor-social-login.
 *
 * GoogleProvider.java on Android rejects any request containing `options.scopes`
 * unless MainActivity implements ModifiedMainActivityForSocialLoginPlugin.
 * Omitting `scopes` lets the plugin apply its default openid + email + profile
 * scopes automatically without modifying MainActivity.java.
 */
export function buildNativeGoogleLoginRequest(): NativeGoogleLoginRequest {
  return {
    provider: "google",
    options: {},
  };
}
