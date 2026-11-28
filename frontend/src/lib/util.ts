// Time + misc helpers. Everything runs in Africa/Accra time, which is UTC+0 with no DST,
// so UTC date arithmetic is exact.
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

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
export const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

const tz = 'UTC';
export const fmtTime = (ms: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(ms);
export const fmtDate = (ms: number) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }).format(ms);
export const fmtDateLong = (ms: number) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz }).format(ms);
export const fmtDateTime = (ms: number) => `${fmtDate(ms)}, ${fmtTime(ms)}`;
export const fmtDay = (key: string) => fmtDate(keyToMs(key));
export const money = (n: number, cur = 'GHS') => `${cur} ${n.toLocaleString('en-GH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export const ago = (ms: number, now: number) => {
  const d = Math.round((now - ms) / MIN);
  if (d < 1) return 'just now';
  if (d < 60) return `${d}m ago`;
  if (d < 1440) return `${Math.floor(d / 60)}h ago`;
  return `${Math.floor(d / 1440)}d ago`;
};
export const inMins = (ms: number, now: number) => Math.max(0, Math.round((ms - now) / MIN));
export const durLabel = (mins: number) => (mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60 ? (mins % 60) + 'm' : ''}`.trim());

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));
export const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
export const chance = (p: number) => Math.random() < p;
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export const maskPhone = (p?: string) => (p ? p.slice(0, 3) + '****' + p.slice(-3) : '—');

// Poisson sample for arrival generation
export const poisson = (lambda: number) => {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= Math.random();
  } while (p > L);
  return k - 1;
};

export const FIRST_NAMES = ['Kwame', 'Kofi', 'Yaw', 'Kwabena', 'Kojo', 'Kwaku', 'Kwasi', 'Ama', 'Akosua', 'Abena', 'Efua', 'Nana', 'Ebo', 'Fiifi', 'Selorm', 'Elikem', 'Mawuli', 'Delali', 'Ibrahim', 'Abdul', 'Mohammed', 'Fuseini', 'Emmanuel', 'Samuel', 'Daniel', 'Prince', 'Michael', 'Isaac', 'Godwin', 'Richmond', 'Bernard', 'Derrick', 'Felix', 'Joel', 'Nii', 'Tetteh', 'Lartey', 'Edem', 'Sena', 'Joseph'];
export const LAST_NAMES = ['Mensah', 'Owusu', 'Boateng', 'Asante', 'Appiah', 'Osei', 'Agyeman', 'Darko', 'Addo', 'Quaye', 'Ofori', 'Antwi', 'Amoah', 'Tetteh', 'Annan', 'Sarpong', 'Danso', 'Nkrumah', 'Acheampong', 'Bonsu', 'Adjei', 'Amponsah', 'Yeboah', 'Ansah', 'Frimpong', 'Issah', 'Alhassan'];
export const randomName = () => `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
export const randomPhone = () => pick(['024', '054', '055', '059', '020', '050', '027', '026']) + String(randInt(1000000, 9999999));
