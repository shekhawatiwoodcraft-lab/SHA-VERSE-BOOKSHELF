import { useMemo, useState } from "react";
import { Check, Palette, RotateCcw } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { useAppTheme } from "@/contexts/AppThemeContext";
import {
  APP_THEME_CATEGORIES,
  SYSTEM_DEFAULT_THEME_ID,
  type AppThemeCategory,
} from "@/lib/theme/appThemes";
import { cn } from "@/lib/utils";

export function ThemeSelectorPanel({ embedded = false }: { embedded?: boolean }) {
  const {
    themes,
    activeTheme,
    activeThemeId,
    savingTheme,
    selectTheme,
    resetToSystemDefault,
  } = useAppTheme();
  const { toast } = useToast();
  const [selectedCategory, setSelectedCategory] = useState<"all" | AppThemeCategory>("all");

  const filteredThemes = useMemo(() => {
    if (selectedCategory === "all") return themes;
    return themes.filter((t) => t.category === selectedCategory);
  }, [selectedCategory, themes]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: themes.length };
    for (const theme of themes) {
      counts[theme.category] = (counts[theme.category] || 0) + 1;
    }
    return counts;
  }, [themes]);

  const handleChooseTheme = async (themeId: string, themeName: string) => {
    await selectTheme(themeId);
    toast({
      title: "Default Theme Updated",
      description: `${themeName} is now your personal default background theme.`,
    });
  };

  const handleResetDefault = async () => {
    await resetToSystemDefault();
    toast({
      title: "System Default Restored",
      description: "Warm Linen eye-comfort theme is now active.",
    });
  };

  const isSystemDefault = activeThemeId === SYSTEM_DEFAULT_THEME_ID;
  const Wrapper = embedded ? "div" : Card;

  return (
    <Wrapper
      className={embedded ? "space-y-5 pt-2" : "p-4 sm:p-6 space-y-5"}
      data-testid="theme-selector-panel"
    >
      {/* Header & Active Theme Summary */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base sm:text-lg font-semibold flex flex-wrap items-center gap-x-2 gap-y-1">
            <Palette className="w-5 h-5 text-primary shrink-0" />
            <span>Background &amp; Eye-Comfort Themes</span>
            <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
              ({themes.length} Themes)
            </span>
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Choose any matte paper, nature pastel, dim dusk, or dark theme. Your selection saves automatically as your personal default every time you open the app.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void handleResetDefault()}
          disabled={isSystemDefault || savingTheme}
          className="gap-1.5 shrink-0 self-start"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {isSystemDefault ? "System Default Active" : "Reset to Default"}
        </Button>
      </div>

      {/* Active Theme Banner */}
      <div className="rounded-xl border border-border bg-secondary/45 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-10 h-10 rounded-lg border border-border/80 shadow-sm shrink-0 flex items-center justify-center"
            style={{ backgroundColor: `hsl(${activeTheme.swatch[0]})` }}
            aria-hidden="true"
          >
            <span
              className="w-4 h-4 rounded-full border border-black/10"
              style={{ backgroundColor: `hsl(${activeTheme.swatch[2]})` }}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold truncate">{activeTheme.name}</span>
              <span className="inline-flex items-center text-[11px] font-medium text-primary">
                Active Default
              </span>
            </div>
            <p className="text-xs text-muted-foreground truncate">{activeTheme.subtitle}</p>
          </div>
        </div>
        {savingTheme && (
          <span className="text-xs text-muted-foreground">Syncing preference...</span>
        )}
      </div>

      {/* Category Filter Tabs */}
      <div
        role="tablist"
        aria-label="Theme categories"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
      >
        {APP_THEME_CATEGORIES.map((category) => {
          const active = selectedCategory === category.id;
          return (
            <button
              key={category.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSelectedCategory(category.id)}
              className={cn(
                "px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors border shrink-0 min-h-[40px]",
                active
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-card text-foreground/85 border-border hover:bg-secondary",
              )}
            >
              {category.label} ({categoryCounts[category.id] || 0})
            </button>
          );
        })}
      </div>

      {/* Theme Grid */}
      <div
        className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3"
        data-testid="theme-options-grid"
      >
        {filteredThemes.map((item) => {
          const isSelected = activeThemeId === item.id;
          const [bgHsl, cardHsl, primaryHsl, fgHsl] = item.swatch;

          return (
            <button
              key={item.id}
              type="button"
              data-testid={`theme-option-${item.id}`}
              aria-pressed={isSelected}
              aria-label={`Select ${item.name} theme (${item.isDark ? "Dark" : "Light"})`}
              onClick={() => void handleChooseTheme(item.id, item.name)}
              className={cn(
                "group text-left rounded-xl border p-2.5 sm:p-3 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected
                  ? "border-primary bg-primary/8 ring-1 ring-primary shadow-sm"
                  : "border-border bg-card/80 hover:border-primary/50 hover:bg-secondary/50",
              )}
            >
              {/* Mini Window Swatch Preview */}
              <div
                className="w-full h-14 sm:h-16 rounded-lg border border-black/10 p-2 sm:p-2.5 flex flex-col justify-between mb-2 overflow-hidden"
                style={{ backgroundColor: `hsl(${bgHsl})` }}
                aria-hidden="true"
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="h-2.5 w-12 sm:w-16 rounded-full opacity-90"
                    style={{ backgroundColor: `hsl(${fgHsl})` }}
                  />
                  <div
                    className="h-3.5 w-6 sm:w-7 rounded-md"
                    style={{ backgroundColor: `hsl(${primaryHsl})` }}
                  />
                </div>
                <div
                  className="w-full h-5 sm:h-6 rounded-md px-2 flex items-center gap-1.5 border border-black/5"
                  style={{ backgroundColor: `hsl(${cardHsl})` }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: `hsl(${primaryHsl})` }}
                  />
                  <span
                    className="h-1.5 w-14 sm:w-20 rounded-full opacity-55"
                    style={{ backgroundColor: `hsl(${fgHsl})` }}
                  />
                </div>
              </div>

              {/* Label & Checkmark */}
              <div className="flex items-start justify-between gap-1.5 sm:gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="text-xs sm:text-sm font-semibold truncate">{item.name}</span>
                    {item.isDefault && (
                      <span className="text-[10px] font-medium text-muted-foreground shrink-0">
                        • Default
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] sm:text-xs text-muted-foreground line-clamp-1 mt-0.5">
                    {item.subtitle}
                  </p>
                </div>

                <span
                  className={cn(
                    "w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 border transition-colors",
                    isSelected
                      ? "bg-primary text-primary-foreground border-primary"
                      : "border-border bg-background/60 text-transparent group-hover:border-primary/40",
                  )}
                >
                  <Check className="w-3 h-3" />
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </Wrapper>
  );
}
