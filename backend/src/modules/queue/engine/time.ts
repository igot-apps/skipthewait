// Africa/Accra is UTC+0 with no daylight saving, so UTC arithmetic gives local times.
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const weekday = (ms: number) => new Date(ms).getUTCDay();
export const dayStart = (ms: number) => Math.floor(ms / DAY) * DAY;
export const keyToMs = (key: string) => Date.parse(key + 'T00:00:00Z');
export const atTime = (key: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return keyToMs(key) + h * HOUR + m * MIN;
};
export const addDays = (key: string, n: number) => dayKey(keyToMs(key) + n * DAY);
export const minutesOfDay = (ms: number) => Math.floor((ms - dayStart(ms)) / MIN);
export const inMins = (ms: number, now: number) => Math.max(0, Math.round((ms - now) / MIN));

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' });
const timeF = fmt({ hour: '2-digit', minute: '2-digit' });
const dateF = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
export const fmtTime = (ms: number) => timeF.format(ms);
export const fmtDate = (ms: number) => dateF.format(ms);
