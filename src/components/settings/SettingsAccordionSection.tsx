import { useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface SettingsAccordionSectionProps {
  title: string;
  subtitle?: string;
  statusLabel?: string;
  icon?: ReactNode;
  defaultOpen?: boolean;
  isOpen?: boolean;
  onToggle?: () => void;
  borderClassName?: string;
  titleClassName?: string;
  testId?: string;
  children: ReactNode;
}

/**
 * Reusable collapsible section for Account & Settings.
 * Supports controlled single-open coordination (`isOpen` + `onToggle`) or uncontrolled mode
 * (`defaultOpen = false`). Keeps child inputs mounted when collapsed via `hidden` so unsaved
 * form state is preserved smoothly when collapsing and reopening sections.
 */
export function SettingsAccordionSection({
  title,
  subtitle,
  statusLabel,
  icon,
  defaultOpen = false,
  isOpen: controlledOpen,
  onToggle,
  borderClassName,
  titleClassName,
  testId,
  children,
}: SettingsAccordionSectionProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(defaultOpen);
  const resolvedOpen = typeof controlledOpen === "boolean" ? controlledOpen : uncontrolledOpen;
  const contentId = useId();
  const headerId = useId();

  const handleToggle = () => {
    if (onToggle) {
      onToggle();
    } else {
      setUncontrolledOpen((prev) => !prev);
    }
  };

  return (
    <Card
      className={cn("overflow-hidden transition-colors", borderClassName)}
      data-testid={testId}
      data-open={String(resolvedOpen)}
    >
      <button
        id={headerId}
        type="button"
        onClick={handleToggle}
        aria-expanded={resolvedOpen}
        aria-controls={contentId}
        data-testid={testId ? `${testId}-toggle` : undefined}
        className="w-full px-4 sm:px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
      >
        <div className="min-w-0 flex items-center gap-3">
          {icon && (
            <span className="w-9 h-9 rounded-lg bg-muted/70 flex items-center justify-center shrink-0">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 className={cn("text-sm sm:text-base font-semibold truncate", titleClassName)}>
                {title}
              </h2>
              {statusLabel && (
                <span className="text-[11px] font-medium text-muted-foreground whitespace-nowrap">
                  · {statusLabel}
                </span>
              )}
            </div>
            {subtitle && (
              <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>

        <span
          aria-hidden="true"
          className={cn(
            "w-8 h-8 rounded-md border border-border/80 bg-background flex items-center justify-center shrink-0 text-muted-foreground transition-colors duration-200",
            resolvedOpen && "bg-primary/10 text-primary border-primary/30",
          )}
        >
          {resolvedOpen ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </span>
      </button>

      <div
        id={contentId}
        role="region"
        aria-labelledby={headerId}
        hidden={!resolvedOpen}
        aria-hidden={!resolvedOpen}
        className={cn(
          "px-4 sm:px-5 pb-5 pt-2 border-t border-border/70",
          !resolvedOpen && "hidden",
        )}
      >
        {children}
      </div>
    </Card>
  );
}
