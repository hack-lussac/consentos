export function calculatePrivacyRiskScore(likelihood: number, impact: number): number {
  if (!Number.isInteger(likelihood) || likelihood < 1 || likelihood > 5) throw new RangeError("likelihood must be an integer from 1 to 5");
  if (!Number.isInteger(impact) || impact < 1 || impact > 5) throw new RangeError("impact must be an integer from 1 to 5");
  return likelihood * impact;
}
