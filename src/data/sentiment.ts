export function sentimentPercent(votes: number, total: number): number {
  return total > 0 ? Math.round(votes * 100 / total) : 0;
}
