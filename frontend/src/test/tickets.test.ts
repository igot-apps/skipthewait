import { beforeEach, describe, expect, it } from 'vitest';
import { myTickets, rememberTicket, rememberedContact, saveContact } from '../lib/tickets';

const t = (token: string, at = Date.now()) => ({ token, code: 'A-001', locationId: 'l', shop: 'Shop', date: '2026-05-11', at });

describe('remembered tickets (no customer accounts)', () => {
  beforeEach(() => localStorage.clear());
  it('keeps newest first and de-duplicates by token', () => {
    rememberTicket(t('a'));
    rememberTicket(t('b'));
    rememberTicket(t('a'));
    expect(myTickets().map((x) => x.token)).toEqual(['a', 'b']);
  });
  it('forgets tickets older than 30 days and survives corrupt storage', () => {
    rememberTicket(t('old', Date.now() - 31 * 86_400_000));
    expect(myTickets()).toEqual([]);
    localStorage.setItem('stw-tickets', '{not json');
    expect(myTickets()).toEqual([]);
  });
  it('remembers contact details', () => {
    expect(rememberedContact()).toEqual({ name: '', phone: '' });
    saveContact({ name: 'Ama', phone: '0244000000' });
    expect(rememberedContact()).toEqual({ name: 'Ama', phone: '0244000000' });
  });
});
