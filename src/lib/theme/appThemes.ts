export type AppThemeCategory =
  | "warm-paper"
  | "calm-nature"
  | "evening-dim"
  | "oled-dark";

export interface AppThemeTokens {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  primaryGlow: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  border: string;
  input: string;
  ring: string;
  gradientSubtle: string;
}

export interface AppThemeDefinition {
  id: string;
  name: string;
  subtitle: string;
  category: AppThemeCategory;
  isDark: boolean;
  isDefault?: boolean;
  /** Preview swatch HSL strings [background, card, primary, foreground] */
  swatch: readonly [string, string, string, string];
  tokens: AppThemeTokens;
}

export const SYSTEM_DEFAULT_THEME_ID = "warm-linen";
export const GUEST_THEME_STORAGE_KEY = "sv_app_theme_guest";
export const USER_THEME_STORAGE_PREFIX = "sv_app_theme_user:";
export const USER_THEME_METADATA_KEY = "preferred_app_theme";

export const APP_THEME_CATEGORIES: ReadonlyArray<{
  id: "all" | AppThemeCategory;
  label: string;
}> = [
  { id: "all", label: "All Themes" },
  { id: "warm-paper", label: "Warm Paper" },
  { id: "calm-nature", label: "Calm Nature" },
  { id: "evening-dim", label: "Dim & Evening" },
  { id: "oled-dark", label: "OLED Dark" },
];

export const APP_THEMES: readonly AppThemeDefinition[] = [
  // =========================================================================
  // 1. WARM PAPER & MATTE DAY (8 Themes — gentle, low-glare reading warmth)
  // =========================================================================
  {
    id: "warm-linen",
    name: "Warm Linen",
    subtitle: "Soft matte linen paper (System Default)",
    category: "warm-paper",
    isDark: false,
    isDefault: true,
    swatch: ["39 28% 90%", "39 32% 94%", "24 68% 46%", "28 24% 16%"],
    tokens: {
      background: "39 28% 90%",
      foreground: "28 24% 16%",
      card: "39 32% 94%",
      cardForeground: "28 24% 16%",
      popover: "39 32% 94%",
      popoverForeground: "28 24% 16%",
      primary: "24 68% 46%",
      primaryForeground: "40 40% 98%",
      primaryGlow: "24 72% 58%",
      secondary: "38 22% 85%",
      secondaryForeground: "28 24% 18%",
      muted: "38 20% 86%",
      mutedForeground: "28 14% 39%",
      accent: "16 74% 52%",
      accentForeground: "40 40% 98%",
      border: "36 18% 81%",
      input: "36 18% 81%",
      ring: "24 68% 46%",
      gradientSubtle: "linear-gradient(180deg, hsl(39 28% 91%), hsl(36 24% 87%))",
    },
  },
  {
    id: "soft-parchment",
    name: "Soft Parchment",
    subtitle: "Classic cream book page with zero white glare",
    category: "warm-paper",
    isDark: false,
    swatch: ["42 35% 88%", "43 40% 93%", "28 60% 42%", "30 28% 15%"],
    tokens: {
      background: "42 35% 88%",
      foreground: "30 28% 15%",
      card: "43 40% 93%",
      cardForeground: "30 28% 15%",
      popover: "43 40% 93%",
      popoverForeground: "30 28% 15%",
      primary: "28 60% 42%",
      primaryForeground: "43 50% 98%",
      primaryGlow: "28 65% 54%",
      secondary: "41 26% 83%",
      secondaryForeground: "30 26% 18%",
      muted: "41 24% 84%",
      mutedForeground: "30 16% 38%",
      accent: "18 65% 48%",
      accentForeground: "43 50% 98%",
      border: "39 22% 79%",
      input: "39 22% 79%",
      ring: "28 60% 42%",
      gradientSubtle: "linear-gradient(180deg, hsl(42 35% 89%), hsl(39 30% 85%))",
    },
  },
  {
    id: "morning-oat",
    name: "Morning Oat",
    subtitle: "Neutral warm oat for crisp daytime comfort",
    category: "warm-paper",
    isDark: false,
    swatch: ["34 22% 89%", "35 26% 93%", "215 48% 44%", "26 18% 17%"],
    tokens: {
      background: "34 22% 89%",
      foreground: "26 18% 17%",
      card: "35 26% 93%",
      cardForeground: "26 18% 17%",
      popover: "35 26% 93%",
      popoverForeground: "26 18% 17%",
      primary: "215 48% 44%",
      primaryForeground: "0 0% 100%",
      primaryGlow: "215 54% 56%",
      secondary: "34 18% 84%",
      secondaryForeground: "26 18% 20%",
      muted: "34 16% 85%",
      mutedForeground: "26 12% 41%",
      accent: "24 68% 50%",
      accentForeground: "0 0% 100%",
      border: "32 16% 80%",
      input: "32 16% 80%",
      ring: "215 48% 44%",
      gradientSubtle: "linear-gradient(180deg, hsl(34 22% 90%), hsl(32 19% 86%))",
    },
  },
  {
    id: "alabaster-sand",
    name: "Alabaster Sand",
    subtitle: "Warm desert sandstone with deep umber ink",
    category: "warm-paper",
    isDark: false,
    swatch: ["36 28% 86%", "37 30% 91%", "19 64% 44%", "25 25% 16%"],
    tokens: {
      background: "36 28% 86%",
      foreground: "25 25% 16%",
      card: "37 30% 91%",
      cardForeground: "25 25% 16%",
      popover: "37 30% 91%",
      popoverForeground: "25 25% 16%",
      primary: "19 64% 44%",
      primaryForeground: "38 40% 98%",
      primaryGlow: "19 70% 56%",
      secondary: "35 22% 81%",
      secondaryForeground: "25 22% 18%",
      muted: "35 20% 82%",
      mutedForeground: "25 14% 37%",
      accent: "34 72% 45%",
      accentForeground: "38 40% 98%",
      border: "34 19% 76%",
      input: "34 19% 76%",
      ring: "19 64% 44%",
      gradientSubtle: "linear-gradient(180deg, hsl(36 28% 87%), hsl(34 24% 83%))",
    },
  },
  {
    id: "buttercream-silk",
    name: "Buttercream Silk",
    subtitle: "Gentle sunlit cream without blue-light spike",
    category: "warm-paper",
    isDark: false,
    swatch: ["46 36% 90%", "46 42% 94%", "35 66% 42%", "32 24% 16%"],
    tokens: {
      background: "46 36% 90%",
      foreground: "32 24% 16%",
      card: "46 42% 94%",
      cardForeground: "32 24% 16%",
      popover: "46 42% 94%",
      popoverForeground: "32 24% 16%",
      primary: "35 66% 42%",
      primaryForeground: "46 40% 98%",
      primaryGlow: "35 72% 54%",
      secondary: "45 26% 85%",
      secondaryForeground: "32 22% 18%",
      muted: "45 24% 86%",
      mutedForeground: "32 14% 39%",
      accent: "20 68% 50%",
      accentForeground: "46 40% 98%",
      border: "43 22% 80%",
      input: "43 22% 80%",
      ring: "35 66% 42%",
      gradientSubtle: "linear-gradient(180deg, hsl(46 36% 91%), hsl(43 30% 87%))",
    },
  },
  {
    id: "soft-ivory",
    name: "Soft Ivory",
    subtitle: "Low-contrast archival paper feel",
    category: "warm-paper",
    isDark: false,
    swatch: ["45 18% 90%", "45 22% 94%", "220 50% 46%", "28 16% 18%"],
    tokens: {
      background: "45 18% 90%",
      foreground: "28 16% 18%",
      card: "45 22% 94%",
      cardForeground: "28 16% 18%",
      popover: "45 22% 94%",
      popoverForeground: "28 16% 18%",
      primary: "220 50% 46%",
      primaryForeground: "0 0% 100%",
      primaryGlow: "220 56% 58%",
      secondary: "44 14% 85%",
      secondaryForeground: "28 16% 20%",
      muted: "44 13% 86%",
      mutedForeground: "28 10% 41%",
      accent: "15 68% 50%",
      accentForeground: "0 0% 100%",
      border: "42 13% 81%",
      input: "42 13% 81%",
      ring: "220 50% 46%",
      gradientSubtle: "linear-gradient(180deg, hsl(45 18% 91%), hsl(42 15% 87%))",
    },
  },
  {
    id: "apricot-cream",
    name: "Apricot Cream",
    subtitle: "Soft pastel peach for relaxed browsing",
    category: "warm-paper",
    isDark: false,
    swatch: ["25 38% 90%", "25 42% 94%", "14 68% 46%", "20 26% 17%"],
    tokens: {
      background: "25 38% 90%",
      foreground: "20 26% 17%",
      card: "25 42% 94%",
      cardForeground: "20 26% 17%",
      popover: "25 42% 94%",
      popoverForeground: "20 26% 17%",
      primary: "14 68% 46%",
      primaryForeground: "25 40% 98%",
      primaryGlow: "14 74% 58%",
      secondary: "25 28% 85%",
      secondaryForeground: "20 24% 19%",
      muted: "25 25% 86%",
      mutedForeground: "20 14% 40%",
      accent: "34 72% 48%",
      accentForeground: "25 40% 98%",
      border: "24 22% 81%",
      input: "24 22% 81%",
      ring: "14 68% 46%",
      gradientSubtle: "linear-gradient(180deg, hsl(25 38% 91%), hsl(22 32% 87%))",
    },
  },
  {
    id: "chai-latte",
    name: "Chai Latte",
    subtitle: "Earthy spiced tan with rich roasted contrast",
    category: "warm-paper",
    isDark: false,
    swatch: ["31 28% 85%", "32 30% 90%", "22 58% 39%", "24 28% 15%"],
    tokens: {
      background: "31 28% 85%",
      foreground: "24 28% 15%",
      card: "32 30% 90%",
      cardForeground: "24 28% 15%",
      popover: "32 30% 90%",
      popoverForeground: "24 28% 15%",
      primary: "22 58% 39%",
      primaryForeground: "35 40% 98%",
      primaryGlow: "22 64% 51%",
      secondary: "31 22% 80%",
      secondaryForeground: "24 24% 18%",
      muted: "31 20% 81%",
      mutedForeground: "24 15% 36%",
      accent: "12 62% 48%",
      accentForeground: "35 40% 98%",
      border: "30 19% 75%",
      input: "30 19% 75%",
      ring: "22 58% 39%",
      gradientSubtle: "linear-gradient(180deg, hsl(31 28% 86%), hsl(29 24% 82%))",
    },
  },

  // =========================================================================
  // 2. CALM NATURE & SOFT PASTELS (8 Themes — gentle botanical hues)
  // =========================================================================
  {
    id: "sage-leaf",
    name: "Sage Leaf",
    subtitle: "Soothing botanical sage for long study hours",
    category: "calm-nature",
    isDark: false,
    swatch: ["142 18% 88%", "142 22% 93%", "152 46% 35%", "150 22% 16%"],
    tokens: {
      background: "142 18% 88%",
      foreground: "150 22% 16%",
      card: "142 22% 93%",
      cardForeground: "150 22% 16%",
      popover: "142 22% 93%",
      popoverForeground: "150 22% 16%",
      primary: "152 46% 35%",
      primaryForeground: "142 35% 98%",
      primaryGlow: "152 50% 47%",
      secondary: "142 14% 83%",
      secondaryForeground: "150 20% 19%",
      muted: "142 13% 84%",
      mutedForeground: "150 12% 38%",
      accent: "28 62% 48%",
      accentForeground: "142 35% 98%",
      border: "142 13% 78%",
      input: "142 13% 78%",
      ring: "152 46% 35%",
      gradientSubtle: "linear-gradient(180deg, hsl(142 18% 89%), hsl(142 15% 85%))",
    },
  },
  {
    id: "eucalyptus-mist",
    name: "Eucalyptus Mist",
    subtitle: "Cool herbal mint-teal to relax tired eyes",
    category: "calm-nature",
    isDark: false,
    swatch: ["165 20% 89%", "165 24% 93%", "172 50% 34%", "172 24% 15%"],
    tokens: {
      background: "165 20% 89%",
      foreground: "172 24% 15%",
      card: "165 24% 93%",
      cardForeground: "172 24% 15%",
      popover: "165 24% 93%",
      popoverForeground: "172 24% 15%",
      primary: "172 50% 34%",
      primaryForeground: "165 35% 98%",
      primaryGlow: "172 54% 46%",
      secondary: "165 15% 84%",
      secondaryForeground: "172 20% 18%",
      muted: "165 14% 85%",
      mutedForeground: "172 13% 38%",
      accent: "18 65% 50%",
      accentForeground: "0 0% 100%",
      border: "165 14% 79%",
      input: "165 14% 79%",
      ring: "172 50% 34%",
      gradientSubtle: "linear-gradient(180deg, hsl(165 20% 90%), hsl(165 17% 86%))",
    },
  },
  {
    id: "moss-vellum",
    name: "Moss Vellum",
    subtitle: "Warm olive-moss tint inspired by forest leaves",
    category: "calm-nature",
    isDark: false,
    swatch: ["92 18% 88%", "92 22% 92%", "104 42% 35%", "96 24% 15%"],
    tokens: {
      background: "92 18% 88%",
      foreground: "96 24% 15%",
      card: "92 22% 92%",
      cardForeground: "96 24% 15%",
      popover: "92 22% 92%",
      popoverForeground: "96 24% 15%",
      primary: "104 42% 35%",
      primaryForeground: "92 35% 98%",
      primaryGlow: "104 48% 46%",
      secondary: "92 14% 83%",
      secondaryForeground: "96 20% 18%",
      muted: "92 13% 84%",
      mutedForeground: "96 12% 38%",
      accent: "28 65% 47%",
      accentForeground: "92 35% 98%",
      border: "92 13% 78%",
      input: "92 13% 78%",
      ring: "104 42% 35%",
      gradientSubtle: "linear-gradient(180deg, hsl(92 18% 89%), hsl(92 15% 85%))",
    },
  },
  {
    id: "misty-sky",
    name: "Misty Sky",
    subtitle: "Muted overcast blue with soft slate ink",
    category: "calm-nature",
    isDark: false,
    swatch: ["208 26% 89%", "208 30% 93%", "214 56% 45%", "215 26% 16%"],
    tokens: {
      background: "208 26% 89%",
      foreground: "215 26% 16%",
      card: "208 30% 93%",
      cardForeground: "215 26% 16%",
      popover: "208 30% 93%",
      popoverForeground: "215 26% 16%",
      primary: "214 56% 45%",
      primaryForeground: "208 40% 98%",
      primaryGlow: "214 62% 57%",
      secondary: "208 20% 84%",
      secondaryForeground: "215 22% 18%",
      muted: "208 18% 85%",
      mutedForeground: "215 14% 39%",
      accent: "16 70% 52%",
      accentForeground: "0 0% 100%",
      border: "208 18% 79%",
      input: "208 18% 79%",
      ring: "214 56% 45%",
      gradientSubtle: "linear-gradient(180deg, hsl(208 26% 90%), hsl(208 22% 86%))",
    },
  },
  {
    id: "lavender-haze",
    name: "Lavender Haze",
    subtitle: "Gentle desaturated lilac for calm focus",
    category: "calm-nature",
    isDark: false,
    swatch: ["260 22% 90%", "260 26% 94%", "262 46% 48%", "260 22% 17%"],
    tokens: {
      background: "260 22% 90%",
      foreground: "260 22% 17%",
      card: "260 26% 94%",
      cardForeground: "260 22% 17%",
      popover: "260 26% 94%",
      popoverForeground: "260 22% 17%",
      primary: "262 46% 48%",
      primaryForeground: "260 40% 98%",
      primaryGlow: "262 52% 60%",
      secondary: "260 16% 85%",
      secondaryForeground: "260 20% 19%",
      muted: "260 15% 86%",
      mutedForeground: "260 12% 40%",
      accent: "330 56% 52%",
      accentForeground: "0 0% 100%",
      border: "260 15% 80%",
      input: "260 15% 80%",
      ring: "262 46% 48%",
      gradientSubtle: "linear-gradient(180deg, hsl(260 22% 91%), hsl(260 18% 87%))",
    },
  },
  {
    id: "blush-rose",
    name: "Blush Rose",
    subtitle: "Muted rose clay paper without bright pink",
    category: "calm-nature",
    isDark: false,
    swatch: ["350 22% 90%", "350 26% 94%", "346 52% 46%", "348 22% 17%"],
    tokens: {
      background: "350 22% 90%",
      foreground: "348 22% 17%",
      card: "350 26% 94%",
      cardForeground: "348 22% 17%",
      popover: "350 26% 94%",
      popoverForeground: "348 22% 17%",
      primary: "346 52% 46%",
      primaryForeground: "350 40% 98%",
      primaryGlow: "346 58% 58%",
      secondary: "350 16% 85%",
      secondaryForeground: "348 20% 19%",
      muted: "350 15% 86%",
      mutedForeground: "348 12% 40%",
      accent: "24 66% 50%",
      accentForeground: "0 0% 100%",
      border: "350 15% 80%",
      input: "350 15% 80%",
      ring: "346 52% 46%",
      gradientSubtle: "linear-gradient(180deg, hsl(350 22% 91%), hsl(350 18% 87%))",
    },
  },
  {
    id: "seafoam-calm",
    name: "Seafoam Calm",
    subtitle: "Tranquil coastal aqua-grey for steady reading",
    category: "calm-nature",
    isDark: false,
    swatch: ["184 20% 89%", "184 24% 93%", "188 52% 36%", "190 24% 16%"],
    tokens: {
      background: "184 20% 89%",
      foreground: "190 24% 16%",
      card: "184 24% 93%",
      cardForeground: "190 24% 16%",
      popover: "184 24% 93%",
      popoverForeground: "190 24% 16%",
      primary: "188 52% 36%",
      primaryForeground: "184 40% 98%",
      primaryGlow: "188 56% 48%",
      secondary: "184 15% 84%",
      secondaryForeground: "190 20% 18%",
      muted: "184 14% 85%",
      mutedForeground: "190 12% 39%",
      accent: "22 68% 50%",
      accentForeground: "0 0% 100%",
      border: "184 14% 79%",
      input: "184 14% 79%",
      ring: "188 52% 36%",
      gradientSubtle: "linear-gradient(180deg, hsl(184 20% 90%), hsl(184 17% 86%))",
    },
  },
  {
    id: "pebble-cloud",
    name: "Pebble Cloud",
    subtitle: "Balanced matte dove-grey with zero glare",
    category: "calm-nature",
    isDark: false,
    swatch: ["215 12% 88%", "215 14% 92%", "218 52% 45%", "218 18% 16%"],
    tokens: {
      background: "215 12% 88%",
      foreground: "218 18% 16%",
      card: "215 14% 92%",
      cardForeground: "218 18% 16%",
      popover: "215 14% 92%",
      popoverForeground: "218 18% 16%",
      primary: "218 52% 45%",
      primaryForeground: "0 0% 100%",
      primaryGlow: "218 58% 57%",
      secondary: "215 10% 83%",
      secondaryForeground: "218 16% 18%",
      muted: "215 10% 84%",
      mutedForeground: "218 10% 39%",
      accent: "16 70% 52%",
      accentForeground: "0 0% 100%",
      border: "215 10% 78%",
      input: "215 10% 78%",
      ring: "218 52% 45%",
      gradientSubtle: "linear-gradient(180deg, hsl(215 12% 89%), hsl(215 10% 85%))",
    },
  },

  // =========================================================================
  // 3. DIM & EVENING COMFORT (7 Themes — soft dusk, softer than pitch black)
  // =========================================================================
  {
    id: "twilight-slate",
    name: "Twilight Slate",
    subtitle: "Gentle evening slate for low-strain dusk reading",
    category: "evening-dim",
    isDark: true,
    swatch: ["220 20% 17%", "220 20% 21%", "212 72% 62%", "40 24% 92%"],
    tokens: {
      background: "220 20% 17%",
      foreground: "40 24% 92%",
      card: "220 20% 21%",
      cardForeground: "40 24% 92%",
      popover: "220 20% 21%",
      popoverForeground: "40 24% 92%",
      primary: "212 72% 62%",
      primaryForeground: "220 28% 12%",
      primaryGlow: "212 76% 72%",
      secondary: "220 18% 25%",
      secondaryForeground: "40 20% 92%",
      muted: "220 16% 24%",
      mutedForeground: "220 12% 70%",
      accent: "24 80% 60%",
      accentForeground: "220 28% 12%",
      border: "220 16% 28%",
      input: "220 16% 28%",
      ring: "212 72% 62%",
      gradientSubtle: "linear-gradient(180deg, hsl(220 20% 17%), hsl(220 20% 19%))",
    },
  },
  {
    id: "warm-espresso",
    name: "Warm Espresso",
    subtitle: "Cozy coffee-roast backdrop with warm cream type",
    category: "evening-dim",
    isDark: true,
    swatch: ["24 22% 15%", "24 22% 19%", "32 76% 60%", "36 30% 91%"],
    tokens: {
      background: "24 22% 15%",
      foreground: "36 30% 91%",
      card: "24 22% 19%",
      cardForeground: "36 30% 91%",
      popover: "24 22% 19%",
      popoverForeground: "36 30% 91%",
      primary: "32 76% 60%",
      primaryForeground: "24 30% 11%",
      primaryGlow: "32 82% 70%",
      secondary: "24 18% 24%",
      secondaryForeground: "36 26% 90%",
      muted: "24 16% 23%",
      mutedForeground: "30 14% 68%",
      accent: "16 78% 60%",
      accentForeground: "24 30% 11%",
      border: "24 16% 27%",
      input: "24 16% 27%",
      ring: "32 76% 60%",
      gradientSubtle: "linear-gradient(180deg, hsl(24 22% 15%), hsl(24 22% 17%))",
    },
  },
  {
    id: "moss-cabin",
    name: "Moss Cabin",
    subtitle: "Warm woodland evening green for relaxed focus",
    category: "evening-dim",
    isDark: true,
    swatch: ["145 18% 15%", "145 18% 19%", "146 52% 55%", "120 18% 91%"],
    tokens: {
      background: "145 18% 15%",
      foreground: "120 18% 91%",
      card: "145 18% 19%",
      cardForeground: "120 18% 91%",
      popover: "145 18% 19%",
      popoverForeground: "120 18% 91%",
      primary: "146 52% 55%",
      primaryForeground: "145 30% 10%",
      primaryGlow: "146 58% 65%",
      secondary: "145 15% 24%",
      secondaryForeground: "120 16% 90%",
      muted: "145 14% 23%",
      mutedForeground: "140 12% 68%",
      accent: "34 74% 58%",
      accentForeground: "145 30% 10%",
      border: "145 14% 27%",
      input: "145 14% 27%",
      ring: "146 52% 55%",
      gradientSubtle: "linear-gradient(180deg, hsl(145 18% 15%), hsl(145 18% 17%))",
    },
  },
  {
    id: "indigo-study",
    name: "Indigo Study",
    subtitle: "Soft study-lamp indigo with sky-blue highlights",
    category: "evening-dim",
    isDark: true,
    swatch: ["232 24% 17%", "232 24% 21%", "228 74% 66%", "225 24% 93%"],
    tokens: {
      background: "232 24% 17%",
      foreground: "225 24% 93%",
      card: "232 24% 21%",
      cardForeground: "225 24% 93%",
      popover: "232 24% 21%",
      popoverForeground: "225 24% 93%",
      primary: "228 74% 66%",
      primaryForeground: "232 32% 11%",
      primaryGlow: "228 78% 76%",
      secondary: "232 20% 26%",
      secondaryForeground: "225 20% 92%",
      muted: "232 18% 25%",
      mutedForeground: "228 14% 70%",
      accent: "26 80% 62%",
      accentForeground: "232 32% 11%",
      border: "232 18% 29%",
      input: "232 18% 29%",
      ring: "228 74% 66%",
      gradientSubtle: "linear-gradient(180deg, hsl(232 24% 17%), hsl(232 24% 19%))",
    },
  },
  {
    id: "plum-velvet",
    name: "Plum Velvet",
    subtitle: "Dusty evening aubergine with soft pearl ink",
    category: "evening-dim",
    isDark: true,
    swatch: ["284 18% 16%", "284 18% 20%", "290 58% 66%", "290 20% 92%"],
    tokens: {
      background: "284 18% 16%",
      foreground: "290 20% 92%",
      card: "284 18% 20%",
      cardForeground: "290 20% 92%",
      popover: "284 18% 20%",
      popoverForeground: "290 20% 92%",
      primary: "290 58% 66%",
      primaryForeground: "284 28% 10%",
      primaryGlow: "290 64% 75%",
      secondary: "284 15% 25%",
      secondaryForeground: "290 18% 91%",
      muted: "284 14% 24%",
      mutedForeground: "284 12% 70%",
      accent: "340 70% 64%",
      accentForeground: "284 28% 10%",
      border: "284 14% 28%",
      input: "284 14% 28%",
      ring: "290 58% 66%",
      gradientSubtle: "linear-gradient(180deg, hsl(284 18% 16%), hsl(284 18% 18%))",
    },
  },
  {
    id: "charcoal-matte",
    name: "Charcoal Matte",
    subtitle: "Neutral matte graphite without harsh black",
    category: "evening-dim",
    isDark: true,
    swatch: ["210 10% 17%", "210 10% 21%", "198 66% 58%", "40 12% 91%"],
    tokens: {
      background: "210 10% 17%",
      foreground: "40 12% 91%",
      card: "210 10% 21%",
      cardForeground: "40 12% 91%",
      popover: "210 10% 21%",
      popoverForeground: "40 12% 91%",
      primary: "198 66% 58%",
      primaryForeground: "210 16% 11%",
      primaryGlow: "198 72% 68%",
      secondary: "210 9% 25%",
      secondaryForeground: "40 10% 90%",
      muted: "210 8% 24%",
      mutedForeground: "210 8% 68%",
      accent: "24 76% 60%",
      accentForeground: "210 16% 11%",
      border: "210 9% 28%",
      input: "210 9% 28%",
      ring: "198 66% 58%",
      gradientSubtle: "linear-gradient(180deg, hsl(210 10% 17%), hsl(210 10% 19%))",
    },
  },
  {
    id: "amber-study",
    name: "Amber Study",
    subtitle: "Blue-light-filtered sepia dusk for bedtime",
    category: "evening-dim",
    isDark: true,
    swatch: ["30 22% 16%", "30 22% 20%", "38 82% 58%", "38 35% 89%"],
    tokens: {
      background: "30 22% 16%",
      foreground: "38 35% 89%",
      card: "30 22% 20%",
      cardForeground: "38 35% 89%",
      popover: "30 22% 20%",
      popoverForeground: "38 35% 89%",
      primary: "38 82% 58%",
      primaryForeground: "30 30% 10%",
      primaryGlow: "38 86% 68%",
      secondary: "30 18% 24%",
      secondaryForeground: "38 30% 88%",
      muted: "30 16% 23%",
      mutedForeground: "34 16% 67%",
      accent: "20 76% 58%",
      accentForeground: "30 30% 10%",
      border: "30 16% 27%",
      input: "30 16% 27%",
      ring: "38 82% 58%",
      gradientSubtle: "linear-gradient(180deg, hsl(30 22% 16%), hsl(30 22% 18%))",
    },
  },

  // =========================================================================
  // 4. DEEP NIGHT & OLED DARK (7 Themes — ultra-low-luminance night comfort)
  // =========================================================================
  {
    id: "midnight-ink",
    name: "Midnight Ink",
    subtitle: "Deep night navy with calm sky-blue accents",
    category: "oled-dark",
    isDark: true,
    swatch: ["225 28% 10%", "225 26% 14%", "214 78% 62%", "220 20% 94%"],
    tokens: {
      background: "225 28% 10%",
      foreground: "220 20% 94%",
      card: "225 26% 14%",
      cardForeground: "220 20% 94%",
      popover: "225 26% 14%",
      popoverForeground: "220 20% 94%",
      primary: "214 78% 62%",
      primaryForeground: "225 32% 9%",
      primaryGlow: "214 82% 72%",
      secondary: "225 22% 18%",
      secondaryForeground: "220 18% 92%",
      muted: "225 20% 18%",
      mutedForeground: "222 14% 66%",
      accent: "24 80% 60%",
      accentForeground: "225 32% 9%",
      border: "225 20% 22%",
      input: "225 20% 22%",
      ring: "214 78% 62%",
      gradientSubtle: "linear-gradient(180deg, hsl(225 28% 10%), hsl(225 26% 12%))",
    },
  },
  {
    id: "nordic-night",
    name: "Nordic Night",
    subtitle: "Polar twilight palette inspired by Nord frost",
    category: "oled-dark",
    isDark: true,
    swatch: ["220 18% 12%", "220 18% 16%", "196 62% 60%", "216 25% 93%"],
    tokens: {
      background: "220 18% 12%",
      foreground: "216 25% 93%",
      card: "220 18% 16%",
      cardForeground: "216 25% 93%",
      popover: "220 18% 16%",
      popoverForeground: "216 25% 93%",
      primary: "196 62% 60%",
      primaryForeground: "220 24% 10%",
      primaryGlow: "196 68% 70%",
      secondary: "220 16% 20%",
      secondaryForeground: "216 22% 92%",
      muted: "220 15% 20%",
      mutedForeground: "218 14% 67%",
      accent: "32 72% 60%",
      accentForeground: "220 24% 10%",
      border: "220 15% 24%",
      input: "220 15% 24%",
      ring: "196 62% 60%",
      gradientSubtle: "linear-gradient(180deg, hsl(220 18% 12%), hsl(220 18% 14%))",
    },
  },
  {
    id: "deep-forest",
    name: "Deep Forest",
    subtitle: "Nocturnal pine night with crisp emerald glow",
    category: "oled-dark",
    isDark: true,
    swatch: ["156 24% 10%", "156 22% 14%", "156 58% 52%", "145 20% 92%"],
    tokens: {
      background: "156 24% 10%",
      foreground: "145 20% 92%",
      card: "156 22% 14%",
      cardForeground: "145 20% 92%",
      popover: "156 22% 14%",
      popoverForeground: "145 20% 92%",
      primary: "156 58% 52%",
      primaryForeground: "156 32% 8%",
      primaryGlow: "156 64% 62%",
      secondary: "156 18% 18%",
      secondaryForeground: "145 18% 91%",
      muted: "156 16% 18%",
      mutedForeground: "152 12% 65%",
      accent: "34 74% 58%",
      accentForeground: "156 32% 8%",
      border: "156 16% 22%",
      input: "156 16% 22%",
      ring: "156 58% 52%",
      gradientSubtle: "linear-gradient(180deg, hsl(156 24% 10%), hsl(156 22% 12%))",
    },
  },
  {
    id: "obsidian-matte",
    name: "Obsidian Matte",
    subtitle: "Deep OLED black for maximum night battery & rest",
    category: "oled-dark",
    isDark: true,
    swatch: ["240 10% 6%", "240 10% 10%", "218 78% 60%", "0 0% 93%"],
    tokens: {
      background: "240 10% 6%",
      foreground: "0 0% 93%",
      card: "240 10% 10%",
      cardForeground: "0 0% 93%",
      popover: "240 10% 10%",
      popoverForeground: "0 0% 93%",
      primary: "218 78% 60%",
      primaryForeground: "240 15% 6%",
      primaryGlow: "218 82% 70%",
      secondary: "240 10% 14%",
      secondaryForeground: "0 0% 92%",
      muted: "240 8% 14%",
      mutedForeground: "240 6% 64%",
      accent: "16 82% 58%",
      accentForeground: "0 0% 100%",
      border: "240 8% 18%",
      input: "240 8% 18%",
      ring: "218 78% 60%",
      gradientSubtle: "linear-gradient(180deg, hsl(240 10% 6%), hsl(240 10% 9%))",
    },
  },
  {
    id: "crimson-dusk",
    name: "Crimson Dusk",
    subtitle: "Ultra-low blue light ruby-night astronomy mode",
    category: "oled-dark",
    isDark: true,
    swatch: ["352 24% 9%", "352 22% 13%", "10 74% 60%", "20 26% 91%"],
    tokens: {
      background: "352 24% 9%",
      foreground: "20 26% 91%",
      card: "352 22% 13%",
      cardForeground: "20 26% 91%",
      popover: "352 22% 13%",
      popoverForeground: "20 26% 91%",
      primary: "10 74% 60%",
      primaryForeground: "352 32% 8%",
      primaryGlow: "10 78% 70%",
      secondary: "352 18% 18%",
      secondaryForeground: "20 22% 90%",
      muted: "352 16% 17%",
      mutedForeground: "352 12% 66%",
      accent: "34 76% 58%",
      accentForeground: "352 32% 8%",
      border: "352 16% 21%",
      input: "352 16% 21%",
      ring: "10 74% 60%",
      gradientSubtle: "linear-gradient(180deg, hsl(352 24% 9%), hsl(352 22% 12%))",
    },
  },
  {
    id: "cobalt-abyss",
    name: "Cobalt Abyss",
    subtitle: "Deep calm oceanic blue with ice highlights",
    category: "oled-dark",
    isDark: true,
    swatch: ["214 32% 10%", "214 30% 14%", "202 80% 58%", "205 24% 93%"],
    tokens: {
      background: "214 32% 10%",
      foreground: "205 24% 93%",
      card: "214 30% 14%",
      cardForeground: "205 24% 93%",
      popover: "214 30% 14%",
      popoverForeground: "205 24% 93%",
      primary: "202 80% 58%",
      primaryForeground: "214 36% 9%",
      primaryGlow: "202 84% 68%",
      secondary: "214 24% 19%",
      secondaryForeground: "205 20% 92%",
      muted: "214 22% 18%",
      mutedForeground: "212 14% 66%",
      accent: "28 78% 60%",
      accentForeground: "214 36% 9%",
      border: "214 22% 23%",
      input: "214 22% 23%",
      ring: "202 80% 58%",
      gradientSubtle: "linear-gradient(180deg, hsl(214 32% 10%), hsl(214 30% 12%))",
    },
  },
  {
    id: "starlit-violet",
    name: "Starlit Violet",
    subtitle: "Muted nocturnal violet with soft pearl text",
    category: "oled-dark",
    isDark: true,
    swatch: ["264 24% 10%", "264 22% 14%", "268 68% 66%", "265 20% 93%"],
    tokens: {
      background: "264 24% 10%",
      foreground: "265 20% 93%",
      card: "264 22% 14%",
      cardForeground: "265 20% 93%",
      popover: "264 22% 14%",
      popoverForeground: "265 20% 93%",
      primary: "268 68% 66%",
      primaryForeground: "264 32% 9%",
      primaryGlow: "268 74% 76%",
      secondary: "264 18% 19%",
      secondaryForeground: "265 18% 92%",
      muted: "264 16% 18%",
      mutedForeground: "264 12% 66%",
      accent: "332 72% 62%",
      accentForeground: "264 32% 9%",
      border: "264 16% 23%",
      input: "264 16% 23%",
      ring: "268 68% 66%",
      gradientSubtle: "linear-gradient(180deg, hsl(264 24% 10%), hsl(264 22% 12%))",
    },
  },
] as const;

const THEME_MAP = new Map<string, AppThemeDefinition>(
  APP_THEMES.map((theme) => [theme.id, theme]),
);

export function isValidAppThemeId(id: unknown): id is string {
  return typeof id === "string" && THEME_MAP.has(id);
}

export function getAppThemeById(id?: string | null): AppThemeDefinition {
  if (id && THEME_MAP.has(id)) {
    return THEME_MAP.get(id)!;
  }
  return THEME_MAP.get(SYSTEM_DEFAULT_THEME_ID)!;
}

export function getUserThemeStorageKey(userId: string): string {
  return `${USER_THEME_STORAGE_PREFIX}${userId}`;
}

export interface ResolveInitialThemeInput {
  userId?: string | null;
  metadataTheme?: unknown;
  storedUserTheme?: unknown;
  storedGuestTheme?: unknown;
}

/**
 * Resolves the initial theme for a user or guest:
 * - Signed-in user: metadata preference -> user-specific localStorage -> SYSTEM_DEFAULT_THEME_ID ("warm-linen").
 *   A first-time login user never inherits a previous user's or guest's local selection.
 * - Signed-out guest: guest localStorage -> SYSTEM_DEFAULT_THEME_ID ("warm-linen").
 */
export function resolveUserInitialTheme({
  userId,
  metadataTheme,
  storedUserTheme,
  storedGuestTheme,
}: ResolveInitialThemeInput): string {
  if (userId) {
    if (isValidAppThemeId(metadataTheme)) return metadataTheme;
    if (isValidAppThemeId(storedUserTheme)) return storedUserTheme;
    return SYSTEM_DEFAULT_THEME_ID;
  }

  if (isValidAppThemeId(storedGuestTheme)) {
    return storedGuestTheme;
  }

  return SYSTEM_DEFAULT_THEME_ID;
}

export function readStoredTheme(
  storage: Pick<Storage, "getItem"> | null | undefined,
  key: string,
): string | null {
  if (!storage) return null;
  try {
    const val = storage.getItem(key);
    return isValidAppThemeId(val) ? val : null;
  } catch {
    return null;
  }
}

export function writeStoredTheme(
  storage: Pick<Storage, "setItem"> | null | undefined,
  key: string,
  themeId: string,
): void {
  if (!storage || !isValidAppThemeId(themeId)) return;
  try {
    storage.setItem(key, themeId);
  } catch {
    // Ignore storage quota or restricted private mode errors
  }
}

export interface MinimalDocumentLike {
  documentElement: {
    style: {
      setProperty: (name: string, value: string) => void;
      colorScheme?: string;
    };
    classList: {
      add: (...tokens: string[]) => void;
      remove: (...tokens: string[]) => void;
    };
    setAttribute: (name: string, value: string) => void;
  };
}

/**
 * Applies the selected theme's CSS custom properties and dark/light class
 * onto the root HTML element so every semantic Tailwind utility updates instantly.
 */
export function applyAppThemeToDocument(
  themeId: string,
  doc: MinimalDocumentLike | null | undefined = typeof document !== "undefined" ? document : null,
): AppThemeDefinition {
  const theme = getAppThemeById(themeId);
  if (!doc) return theme;

  const root = doc.documentElement;
  const { tokens } = theme;

  root.style.setProperty("--background", tokens.background);
  root.style.setProperty("--foreground", tokens.foreground);
  root.style.setProperty("--card", tokens.card);
  root.style.setProperty("--card-foreground", tokens.cardForeground);
  root.style.setProperty("--popover", tokens.popover);
  root.style.setProperty("--popover-foreground", tokens.popoverForeground);
  root.style.setProperty("--primary", tokens.primary);
  root.style.setProperty("--primary-foreground", tokens.primaryForeground);
  root.style.setProperty("--primary-glow", tokens.primaryGlow);
  root.style.setProperty("--secondary", tokens.secondary);
  root.style.setProperty("--secondary-foreground", tokens.secondaryForeground);
  root.style.setProperty("--muted", tokens.muted);
  root.style.setProperty("--muted-foreground", tokens.mutedForeground);
  root.style.setProperty("--accent", tokens.accent);
  root.style.setProperty("--accent-foreground", tokens.accentForeground);
  root.style.setProperty("--border", tokens.border);
  root.style.setProperty("--input", tokens.input);
  root.style.setProperty("--ring", tokens.ring);
  root.style.setProperty("--gradient-subtle", tokens.gradientSubtle);
  root.style.setProperty(
    "--gradient-primary",
    `linear-gradient(135deg, hsl(${tokens.primary}), hsl(${tokens.primaryGlow}))`,
  );

  root.setAttribute("data-app-theme", theme.id);
  root.style.colorScheme = theme.isDark ? "dark" : "light";

  if (theme.isDark) {
    root.classList.add("dark");
    root.classList.remove("light");
  } else {
    root.classList.add("light");
    root.classList.remove("dark");
  }

  return theme;
}
