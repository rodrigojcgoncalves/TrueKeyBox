import {
  camelotToCanonical,
  formatCanonicalKey,
  getCamelotPosition,
  type CanonicalKey,
  type KeyNotation,
} from "../types";

interface KeyBadgeProps {
  canonical?: CanonicalKey | null;
  camelotFallback?: string | null;
  rawFallback?: string | null;
  notation: KeyNotation;
  compact?: boolean;
  emphasis?: boolean;
}

export function KeyBadge({
  canonical,
  camelotFallback,
  rawFallback,
  notation,
  compact = false,
  emphasis = false,
}: KeyBadgeProps) {
  const resolved = canonical ?? camelotToCanonical(camelotFallback);
  const pos = getCamelotPosition(resolved);

  if (!resolved || !pos) {
    const label = rawFallback && rawFallback.trim() !== "" ? rawFallback : "—";
    return (
      <span className={`key-empty${compact ? " is-compact" : ""}`}>
        {label}
      </span>
    );
  }

  const label = formatCanonicalKey(resolved, notation);
  const classes = [
    "key-badge",
    `camelot-${pos.num}`,
    pos.letter === "B" ? "is-major" : "is-minor",
    compact ? "is-compact" : "",
    emphasis ? "is-emphasis" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return <span className={classes}>{label}</span>;
}
