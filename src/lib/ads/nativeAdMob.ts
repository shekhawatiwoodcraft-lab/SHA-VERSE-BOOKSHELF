/**
 * Thin wrapper around @capacitor-community/admob.
 *
 * - On native (Android/iOS): forwards calls to the real AdMob SDK.
 * - On web (Lovable preview, PWA): becomes a no-op so existing UI placeholders
 *   keep rendering exactly as before.
 *
 * This wrapper is the ONLY place that imports the AdMob plugin so the web
 * build never pulls in native-only code paths.
 */

import { Capacitor } from '@capacitor/core';
import { ADS_HIDDEN, USE_TEST_ADS } from './adConfig';

export const isNative = (): boolean => Capacitor.isNativePlatform();

let initialized = false;
let initPromise: Promise<boolean> | null = null;

export async function initAdMob(): Promise<boolean> {
  if (!isNative() || ADS_HIDDEN) return false;
  if (initialized) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const { AdMob } = await import('@capacitor-community/admob');
      await AdMob.initialize({
        initializeForTesting: USE_TEST_ADS,
        testingDevices: [],
      });
      initialized = true;
      if (USE_TEST_ADS) {
        // eslint-disable-next-line no-console
        console.log('[AdMob] initialized', { testMode: USE_TEST_ADS });
      }
      return true;
    } catch (err) {
      // Allow retry on subsequent ad requests after transient startup/network failure.
      initPromise = null;
      console.error('[AdMob] init failed', err);
      return false;
    }
  })();

  return initPromise;
}

/** Tracks how many mounted components currently want the sticky banner. */
let bannerRefs = 0;
let bannerVisible = false;
let bannerShowingPromise: Promise<boolean> | null = null;

export async function showBanner(adUnitId: string): Promise<boolean> {
  if (!isNative() || ADS_HIDDEN || !adUnitId) return false;
  bannerRefs += 1;
  if (bannerVisible) return true;
  if (bannerShowingPromise) return bannerShowingPromise;

  bannerShowingPromise = (async () => {
    try {
      const ready = await initAdMob();
      if (!ready) return false;
      // If every consumer unmounted while initializing, do not display a stale overlay.
      if (bannerRefs <= 0) return false;

      const { AdMob, BannerAdSize, BannerAdPosition } = await import('@capacitor-community/admob');
      await AdMob.showBanner({
        adId: adUnitId,
        adSize: BannerAdSize.ADAPTIVE_BANNER,
        position: BannerAdPosition.BOTTOM_CENTER,
        margin: 0,
        isTesting: USE_TEST_ADS,
      });

      if (bannerRefs <= 0) {
        await AdMob.hideBanner().catch(() => {});
        bannerVisible = false;
        return false;
      }

      bannerVisible = true;
      return true;
    } catch (err) {
      bannerVisible = false;
      console.error('[AdMob] showBanner failed', err);
      return false;
    } finally {
      bannerShowingPromise = null;
    }
  })();

  return bannerShowingPromise;
}

/** Called on unmount — only removes the banner when no component needs it. */
export async function releaseBanner(): Promise<void> {
  if (!isNative()) return;
  bannerRefs = Math.max(0, bannerRefs - 1);
  if (bannerRefs > 0 || !bannerVisible) return;
  bannerVisible = false;
  await hideBanner();
}

export async function hideBanner(): Promise<void> {
  if (!isNative()) return;
  bannerVisible = false;
  try {
    const { AdMob } = await import('@capacitor-community/admob');
    await AdMob.hideBanner();
  } catch {
    /* no-op */
  }
}

let isShowingRewarded = false;

/** Show a rewarded video ad. Returns true if the user earned the reward. */
export async function showRewarded(adUnitId: string): Promise<boolean> {
  if (ADS_HIDDEN || !adUnitId) return false;
  if (!isNative()) {
    // Web has no verifiable rewarded-ad inventory. Only simulate in test mode
    // (dev flow). In production web, do NOT grant a reward — otherwise users
    // could earn rewards without ever watching an ad.
    if (USE_TEST_ADS) {
      await new Promise((r) => setTimeout(r, 3000));
      return true;
    }
    return false;
  }
  if (isShowingRewarded) return false;
  isShowingRewarded = true;
  try {
    const ready = await initAdMob();
    if (!ready) return false;
    const { AdMob } = await import('@capacitor-community/admob');
    await AdMob.prepareRewardVideoAd({ adId: adUnitId, isTesting: USE_TEST_ADS });
    const result = await AdMob.showRewardVideoAd();
    return Boolean(result && (typeof result.amount !== 'number' || result.amount > 0));
  } catch (err) {
    console.error('[AdMob] showRewarded failed', err);
    return false;
  } finally {
    isShowingRewarded = false;
  }
}
