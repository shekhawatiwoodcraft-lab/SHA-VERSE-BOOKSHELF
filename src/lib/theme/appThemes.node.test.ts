import test from "node:test";
import assert from "node:assert/strict";
import {
  APP_THEMES,
  APP_THEME_CATEGORIES,
  GUEST_THEME_STORAGE_KEY,
  SYSTEM_DEFAULT_THEME_ID,
  applyAppThemeToDocument,
  getAppThemeById,
  getUserThemeStorageKey,
  isValidAppThemeId,
  readStoredTheme,
  resolveUserInitialTheme,
  writeStoredTheme,
} from "./appThemes";

test("provides 30 distinct eye-comfort themes including warm-linen system default", () => {
  assert.equal(APP_THEMES.length, 30);
  assert.ok(APP_THEMES.length >= 25 && APP_THEMES.length <= 30);

  const ids = new Set(APP_THEMES.map((t) => t.id));
  assert.equal(ids.size, APP_THEMES.length, "Every theme must have a unique id");

  const defaultTheme = getAppThemeById(SYSTEM_DEFAULT_THEME_ID);
  assert.equal(defaultTheme.id, "warm-linen");
  assert.equal(defaultTheme.isDark, false);

  const validCategoryIds = new Set(APP_THEME_CATEGORIES.map((c) => c.id));
  for (const theme of APP_THEMES) {
    assert.ok(validCategoryIds.has(theme.category));
    assert.equal(theme.swatch.length, 4);
    assert.ok(theme.tokens.background.length > 0);
    assert.ok(theme.tokens.foreground.length > 0);
    assert.ok(theme.tokens.card.length > 0);
    assert.ok(theme.tokens.gradientSubtle.includes("linear-gradient"));
  }
});

test("first-time signed-in users get system default theme even if another user or guest picked a theme", () => {
  const firstTimeResolved = resolveUserInitialTheme({
    userId: "user-new-123",
    metadataTheme: undefined,
    storedUserTheme: null,
    storedGuestTheme: "obsidian-matte",
  });

  assert.equal(firstTimeResolved, SYSTEM_DEFAULT_THEME_ID);
});

test("each user retains their own independent default theme across sessions", () => {
  const userA = resolveUserInitialTheme({
    userId: "user-a",
    metadataTheme: "midnight-ink",
    storedUserTheme: "sage-leaf",
    storedGuestTheme: "warm-linen",
  });
  assert.equal(userA, "midnight-ink");

  const userB = resolveUserInitialTheme({
    userId: "user-b",
    metadataTheme: null,
    storedUserTheme: "sage-leaf",
    storedGuestTheme: "midnight-ink",
  });
  assert.equal(userB, "sage-leaf");

  const userFallbackToDefault = resolveUserInitialTheme({
    userId: "user-c",
    metadataTheme: "non-existent-theme",
    storedUserTheme: "also-invalid",
    storedGuestTheme: "twilight-slate",
  });
  assert.equal(userFallbackToDefault, SYSTEM_DEFAULT_THEME_ID);
});

test("guest session falls back safely to guest storage then system default", () => {
  assert.equal(
    resolveUserInitialTheme({ userId: null, storedGuestTheme: "eucalyptus-mist" }),
    "eucalyptus-mist",
  );
  assert.equal(
    resolveUserInitialTheme({ userId: null, storedGuestTheme: "invalid" }),
    SYSTEM_DEFAULT_THEME_ID,
  );
});

test("per-user storage helpers validate theme ids and isolate keys per userId", () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  const keyA = getUserThemeStorageKey("alice");
  const keyB = getUserThemeStorageKey("bob");
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, GUEST_THEME_STORAGE_KEY);

  writeStoredTheme(mockStorage, keyA, "twilight-slate");
  writeStoredTheme(mockStorage, keyB, "invalid-id");

  assert.equal(readStoredTheme(mockStorage, keyA), "twilight-slate");
  assert.equal(readStoredTheme(mockStorage, keyB), null);
  assert.equal(isValidAppThemeId("warm-linen"), true);
  assert.equal(isValidAppThemeId("unknown"), false);
});

test("applyAppThemeToDocument updates CSS custom properties, data attribute, and dark/light classes", () => {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const classes = new Set<string>();

  const mockDoc = {
    documentElement: {
      style: {
        setProperty: (k: string, v: string) => props.set(k, v),
        colorScheme: "",
      },
      classList: {
        add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
        remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
      },
      setAttribute: (k: string, v: string) => attrs.set(k, v),
    },
  };

  const darkApplied = applyAppThemeToDocument("midnight-ink", mockDoc);
  assert.equal(darkApplied.id, "midnight-ink");
  assert.equal(attrs.get("data-app-theme"), "midnight-ink");
  assert.equal(mockDoc.documentElement.style.colorScheme, "dark");
  assert.equal(classes.has("dark"), true);
  assert.equal(classes.has("light"), false);
  assert.equal(props.get("--background"), darkApplied.tokens.background);
  assert.equal(props.get("--card"), darkApplied.tokens.card);

  const lightApplied = applyAppThemeToDocument("sage-leaf", mockDoc);
  assert.equal(lightApplied.id, "sage-leaf");
  assert.equal(attrs.get("data-app-theme"), "sage-leaf");
  assert.equal(mockDoc.documentElement.style.colorScheme, "light");
  assert.equal(classes.has("light"), true);
  assert.equal(classes.has("dark"), false);
  assert.equal(props.get("--background"), lightApplied.tokens.background);
});
