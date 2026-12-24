const DAY_MS = 86_400_000;

export interface RampFields {
  dailyLimit: number | null;
  rampStartedAt: Date | null;
  rampStart: number | null;
  rampStep: number | null;
}

/** Today's limit of an account. During a slow start it grows each UTC day up to dailyLimit. */
export function effectiveDailyLimit(sender: RampFields, now: Date): number | null {
  const { dailyLimit, rampStartedAt, rampStart, rampStep } = sender;
  if (!rampStartedAt || !rampStart || !rampStep || !dailyLimit) return dailyLimit;
  const day = (date: Date) => Math.floor(date.getTime() / DAY_MS);
  const days = Math.max(0, day(now) - day(rampStartedAt));
  return Math.min(dailyLimit, rampStart + days * rampStep);
}
