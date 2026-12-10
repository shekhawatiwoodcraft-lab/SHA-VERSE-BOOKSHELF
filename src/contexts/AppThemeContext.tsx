import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTheme } from "next-themes";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import {
  APP_THEMES,
  GUEST_THEME_STORAGE_KEY,
  SYSTEM_DEFAULT_THEME_ID,
  USER_THEME_METADATA_KEY,
  applyAppThemeToDocument,
  getAppThemeById,
  getUserThemeStorageKey,
  isValidAppThemeId,
  readStoredTheme,
  resolveUserInitialTheme,
  writeStoredTheme,
  type AppThemeDefinition,
} from "@/lib/theme/appThemes";

interface AppThemeContextValue {
  themes: readonly AppThemeDefinition[];
  activeThemeId: string;
  activeTheme: AppThemeDefinition;
  savingTheme: boolean;
  selectTheme: (themeId: string) => Promise<void>;
  resetToSystemDefault: () => Promise<void>;
}

const AppThemeContext = createContext<AppThemeContextValue | undefined>(undefined);

export const AppThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading: authLoading } = useAuth();
  const { setTheme: setNextTheme } = useTheme();

  const [activeThemeId, setActiveThemeId] = useState<string>(() => {
    if (typeof window === "undefined") return SYSTEM_DEFAULT_THEME_ID;
    return resolveUserInitialTheme({
      userId: null,
      storedGuestTheme: readStoredTheme(window.localStorage, GUEST_THEME_STORAGE_KEY),
    });
  });

  const [savingTheme, setSavingTheme] = useState(false);

  // Resolve and apply the active user's personal theme (or system default for first-time users)
  useEffect(() => {
    if (authLoading || typeof window === "undefined") return;

    const userId = user?.id ?? null;
    const metadataTheme = user?.user_metadata?.[USER_THEME_METADATA_KEY];
    const storedUserTheme = userId
      ? readStoredTheme(window.localStorage, getUserThemeStorageKey(userId))
      : null;
    const storedGuestTheme = readStoredTheme(window.localStorage, GUEST_THEME_STORAGE_KEY);

    const resolved = resolveUserInitialTheme({
      userId,
      metadataTheme,
      storedUserTheme,
      storedGuestTheme,
    });

    if (userId && isValidAppThemeId(metadataTheme)) {
      writeStoredTheme(window.localStorage, getUserThemeStorageKey(userId), metadataTheme);
    }

    setActiveThemeId(resolved);
  }, [authLoading, user?.id, user?.user_metadata]);

  // Paint CSS tokens immediately whenever activeThemeId changes
  useLayoutEffect(() => {
    const applied = applyAppThemeToDocument(activeThemeId);
    setNextTheme(applied.isDark ? "dark" : "light");
  }, [activeThemeId, setNextTheme]);

  const selectTheme = useCallback(
    async (nextId: string) => {
      if (!isValidAppThemeId(nextId)) return;

      setActiveThemeId(nextId);
      const applied = applyAppThemeToDocument(nextId);
      setNextTheme(applied.isDark ? "dark" : "light");

      if (typeof window !== "undefined") {
        if (user?.id) {
          writeStoredTheme(window.localStorage, getUserThemeStorageKey(user.id), nextId);
        } else {
          writeStoredTheme(window.localStorage, GUEST_THEME_STORAGE_KEY, nextId);
        }
      }

      if (user?.id) {
        setSavingTheme(true);
        try {
          await supabase.auth.updateUser({
            data: { [USER_THEME_METADATA_KEY]: nextId },
          });
        } catch {
          // Local per-user persistence already applied cleanly even offline
        } finally {
          setSavingTheme(false);
        }
      }
    },
    [setNextTheme, user?.id],
  );

  const resetToSystemDefault = useCallback(async () => {
    await selectTheme(SYSTEM_DEFAULT_THEME_ID);
  }, [selectTheme]);

  const activeTheme = useMemo(() => getAppThemeById(activeThemeId), [activeThemeId]);

  const value = useMemo<AppThemeContextValue>(
    () => ({
      themes: APP_THEMES,
      activeThemeId: activeTheme.id,
      activeTheme,
      savingTheme,
      selectTheme,
      resetToSystemDefault,
    }),
    [activeTheme, savingTheme, selectTheme, resetToSystemDefault],
  );

  return <AppThemeContext.Provider value={value}>{children}</AppThemeContext.Provider>;
};

export function useAppTheme(): AppThemeContextValue {
  const ctx = useContext(AppThemeContext);
  if (!ctx) {
    throw new Error("useAppTheme must be used within an AppThemeProvider");
  }
  return ctx;
}
