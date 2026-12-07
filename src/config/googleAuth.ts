/**
 * Google sign-in configuration.
 *
 * ─────────────────────────────────────────────────────────────────────────
 *  WEB LOGIN par iska koi asar NAHI hota — website Lovable managed OAuth
 *  use karti rahegi. Yeh sirf native (Capacitor) app ke liye hai.
 * ─────────────────────────────────────────────────────────────────────────
 *
 * ⚠️ Sabse important baat (yahi confusion ka source hai):
 *  Native Google sign-in me app hamesha **WEB client ID** hi plugin ko deta
 *  hai — Android client ID kabhi code me nahi jata. Android client sirf
 *  Google Cloud me register hota hai (package name + SHA-1) taaki Google
 *  Play Services aapke APK ko "trusted" maane. Us Android client ki wajah se
 *  jo idToken milta hai uska `aud` = WEB client ID hota hai, aur Supabase
 *  (Lovable Cloud) usi WEB client ID se verify karta hai.
 */

/** Web application OAuth client (Google Cloud project: sha-verse-bookshelf-e4f6b). */
export const GOOGLE_WEB_CLIENT_ID =
  "818532646341-qn2pennd5qs5p6cb21co2r87m7scr359.apps.googleusercontent.com";

/**
 * Android OAuth client — sirf reference / debugging ke liye rakha hai.
 * Ye plugin ko PASS NAHI hota (aur karna bhi nahi chahiye).
 *
 * Google Cloud → Clients → "SHA-VERSE: THE BOOKSHELF (Android)"
 *   Package name : com.shaverse.bookshelf
 *   SHA-1        : GOOGLE_ANDROID_SHA1 (neeche)
 */
export const GOOGLE_ANDROID_CLIENT_ID = "";

/**
 * Signing keystore SHA-1 jo Google Cloud Android client me registered hai.
 * Note: Android Studio se direct Run (Debug APK) chalane ke liye apne PC ke
 * local `debug.keystore` ka SHA-1 bhi ek alag Android OAuth Client ke roop me
 * Google Cloud Console (same package name: com.shaverse.bookshelf) me add karein.
 */
export const GOOGLE_ANDROID_SHA1 =
  "73:21:DB:20:86:D0:15:A2:E7:E4:3A:CC:04:BA:D5:F2:6B:D9:ED:A7";

/** Android package name / applicationId (AndroidManifest.xml / build.gradle / capacitor.config.ts). */
export const ANDROID_PACKAGE_NAME = "com.shaverse.bookshelf";

/**
 * iOS client ID (sirf tab chahiye jab iOS native build banao).
 * Android-only ke liye khaali chhod sakte ho.
 */
export const GOOGLE_IOS_CLIENT_ID = "";
