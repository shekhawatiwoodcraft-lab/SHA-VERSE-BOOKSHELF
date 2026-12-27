import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { useNavigate } from 'react-router-dom';
import { registerCurrentSession, clearDeviceToken } from '@/lib/sessionTracker';
import { startSessionRevocationWatcher, stopSessionRevocationWatcher } from '@/lib/sessionRevocationWatcher';
import { unregisterCurrentDevicePushToken } from '@/lib/notifications/pushClient';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const syncRealtimeAuth = (currentSession: Session | null) => {
    try {
      supabase.realtime.setAuth(currentSession?.access_token ?? null);
    } catch {
      /* ignore transient realtime auth sync error */
    }
  };

  useEffect(() => {
    let mounted = true;

    const verifyNotBannedAndActivate = async (currentSession: Session | null) => {
      const currentUser = currentSession?.user;
      if (!currentUser) return;

      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, is_banned')
          .eq('id', currentUser.id)
          .maybeSingle();

        if (!error && (data as { is_banned?: boolean } | null)?.is_banned === true) {
          stopSessionRevocationWatcher();
          clearDeviceToken();
          await supabase.auth.signOut().catch(() => undefined);
          if (!mounted) return;
          setSession(null);
          setUser(null);
          navigate('/auth?banned=1', { replace: true });
          return;
        }
      } catch {
        // Ignore gracefully if schema migration for is_banned is pending
      }

      if (!mounted) return;
      registerCurrentSession();
      startSessionRevocationWatcher(currentUser.id);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, nextSession) => {
        syncRealtimeAuth(nextSession);
        setSession(nextSession);
        setUser(nextSession?.user ?? null);
        setLoading(false);

        if (nextSession?.user && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
          setTimeout(() => {
            void verifyNotBannedAndActivate(nextSession);
          }, 0);
        }

        if (event === 'SIGNED_OUT') {
          stopSessionRevocationWatcher();
        }
      }
    );

    supabase.auth.getSession()
      .then(({ data: { session: existingSession } }) => {
        syncRealtimeAuth(existingSession);
        setSession(existingSession);
        setUser(existingSession?.user ?? null);
        setLoading(false);
        if (existingSession?.user) {
          setTimeout(() => {
            void verifyNotBannedAndActivate(existingSession);
          }, 0);
        }
      })
      .catch((err) => {
        console.warn('[AuthContext] Session restore failed:', err);
        setLoading(false);
      });

    return () => {
      mounted = false;
      subscription.unsubscribe();
      stopSessionRevocationWatcher();
    };
  }, [navigate]);

  const signOut = async () => {
    stopSessionRevocationWatcher();
    await unregisterCurrentDevicePushToken().catch(() => undefined);
    clearDeviceToken();
    try {
      await supabase.auth.signOut();
    } catch {
      // Ensure local session state clears even if network signOut fails
    } finally {
      setSession(null);
      setUser(null);
      navigate('/auth', { replace: true });
    }
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
