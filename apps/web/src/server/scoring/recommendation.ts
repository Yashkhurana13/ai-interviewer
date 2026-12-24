export type Area = "technical" | "projects" | "communication";
export type Scored = { area: Area; weight: number; score: number | null };

// Weighted mean of the competencies that were scored, on unrounded values. Null when none were.
function weighted(items: Scored[]) {
  const scored = items.filter(item => item.score !== null);
  const weight = scored.reduce((sum, item) => sum + item.weight, 0);
  return weight > 0 ? scored.reduce((sum, item) => sum + item.weight * item.score!, 0) / weight : null;
}

// Decision 0010: Strong yes at a weighted score of 4.0 or more with no competency below 3,
// No below 3.0, Maybe otherwise. Only a completed interview gets a recommendation.
export function summarise(items: Scored[], completed: boolean) {
  const overallScore = weighted(items);
  const areaScores = Object.fromEntries((["technical", "projects", "communication"] as const)
    .map(area => [area, weighted(items.filter(item => item.area === area))]));
  const recommendation = !completed || overallScore === null || items.some(item => item.score === null) ? null
    : overallScore >= 4 && items.every(item => item.score! >= 3) ? "Strong yes" : overallScore < 3 ? "No" : "Maybe";
  return { overallScore, areaScores, recommendation };
}
