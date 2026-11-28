// Server clock. ENABLE_TEST_CLOCK=true (never in production) lets tests and local testing move time forward.
let offsetMs = 0;

export const testClockEnabled = process.env.ENABLE_TEST_CLOCK === 'true' && process.env.NODE_ENV !== 'production';

export const nowMs = () => Date.now() + offsetMs;

export function setClockOffset(ms: number) {
  if (!testClockEnabled) throw new Error('Test clock is disabled');
  offsetMs = ms;
}
export const clockOffset = () => offsetMs;
