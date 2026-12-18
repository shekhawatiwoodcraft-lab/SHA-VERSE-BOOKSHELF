/**
 * Watches for remote session revocation, account deactivation, admin ban, and account deletion.
 * If THIS device's session row is deleted from `user_sessions`, OR the user's profile is
 * flipped to `is_deactivated = true` / `is_banned = true`, OR the user's profile is deleted,
 * we immediately sign out and redirect to /auth so enforcement is instant in real time.
 */
import { supabase } from '@/integrations/supabase/client';
import { getCurrentDeviceToken, clearDeviceToken } from '@/lib/sessionTracker';

let activeChannel: ReturnType<typeof supabase.channel> | null = null;
let activeUserId: string | null = null;
let forcingOut = false;

async function forceSignOut(reason: string, queryFlag?: 'banned' | 'deleted') {
  if (forcingOut) return;
  forcingOut = true;
  try {
    console.warn('[sessionRevocation] forcing sign out:', reason);
    clearDeviceToken();
    await supabase.auth.signOut();
  } catch (e) {
    console.warn('[sessionRevocation] signOut failed', e);
  } finally {
    forcingOut = false;
    if (typeof window !== 'undefined' && window.location.pathname !== '/auth') {
      const suffix = queryFlag ? `?${queryFlag}=1` : '';
      window.location.href = `/auth${suffix}`;
    }
  }
}

export function startSessionRevocationWatcher(userId: string) {
  if (activeUserId === userId && activeChannel) return;
  stopSessionRevocationWatcher();

  activeUserId = userId;
  const localToken = getCurrentDeviceToken();

  const channel = supabase
    .channel(`session-revocation-${userId}-${Date.now()}`)
    // 1) Our own user_sessions row got deleted → another device kicked us or admin banned/deleted us
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'user_sessions',
        filter: `user_id=eq.${userId}`,
      },
      (payload: { old?: { session_token?: string } }) => {
        const deletedToken = payload?.old?.session_token;
        if (!deletedToken || deletedToken === localToken) {
          void forceSignOut('session row deleted');
        }
      }
    )
    // 2) Profile flipped to banned or deactivated → immediately sign out every active device
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'profiles',
        filter: `id=eq.${userId}`,
      },
      (payload: { new?: { is_deactivated?: boolean; is_banned?: boolean } }) => {
        if (payload?.new?.is_banned === true) {
          void forceSignOut('account banned by administrator', 'banned');
          return;
        }
        if (payload?.new?.is_deactivated === true) {
          void forceSignOut('account deactivated');
        }
      }
    )
    // 3) Profile permanently deleted by admin → sign out immediately
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'profiles',
        filter: `id=eq.${userId}`,
      },
      () => {
        void forceSignOut('account permanently deleted by administrator', 'deleted');
      }
    )
    .subscribe();

  activeChannel = channel;
}

export function stopSessionRevocationWatcher() {
  if (activeChannel) {
    try {
      supabase.removeChannel(activeChannel);
    } catch {
      // Ignore cleanup errors when socket channel is already closed
    }
    activeChannel = null;
  }
  activeUserId = null;
}
