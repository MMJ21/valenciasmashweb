export type ExternalScore = string | number | null | undefined;

function numericValue(value: ExternalScore): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isDisqualifiedSet(
  displayScore: string | null,
  scores: readonly ExternalScore[],
): boolean {
  return (
    displayScore?.trim().toUpperCase() === "DQ" ||
    scores.some((score) => {
      const value = numericValue(score);
      return value !== null && value < 0;
    })
  );
}

export function normalizeSetScore(value: ExternalScore): number | null {
  const parsed = numericValue(value);
  return parsed !== null && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
