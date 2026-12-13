/** GitHub's upper limit for artifact retention; a public repository allows at most 90. */
export const MAX_RETENTION_DAYS = 400;

/**
 * Parse the `report-retention-days` input. Empty means "not set", so the
 * repository's default retention applies. Anything else must be a whole number
 * from 1 to 400.
 */
export function parseRetentionDays(input: string): number | undefined {
  const value = input.trim();
  if (value === "") {
    return undefined;
  }
  const days = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(days >= 1 && days <= MAX_RETENTION_DAYS)) {
    throw new Error(
      `report-retention-days must be a whole number from 1 to ${MAX_RETENTION_DAYS} (got '${input}')`,
    );
  }
  return days;
}
