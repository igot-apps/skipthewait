// Tickets this browser holds (customers have no account; the private link is the key).
export interface MyTicket { token: string; code: string; locationId: string; shop: string; date: string; at: number }

const KEY = 'stw-tickets';
export function myTickets(): MyTicket[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]') as MyTicket[];
    const cutoff = Date.now() - 30 * 86_400_000;
    return list.filter((t) => t.at > cutoff);
  } catch {
    return [];
  }
}
export function rememberTicket(t: MyTicket) {
  const list = [t, ...myTickets().filter((x) => x.token !== t.token)].slice(0, 30);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
}
export function rememberedContact(): { name: string; phone: string } {
  try { return JSON.parse(localStorage.getItem('stw-contact') || '') as { name: string; phone: string }; } catch { return { name: '', phone: '' }; }
}
export function saveContact(c: { name: string; phone: string }) {
  try { localStorage.setItem('stw-contact', JSON.stringify(c)); } catch { /* storage blocked */ }
}
