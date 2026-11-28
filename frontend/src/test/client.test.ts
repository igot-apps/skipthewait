import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, deviceId } from '../api/client';
import { useAuth } from '../store/auth';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let fetchMock: ReturnType<typeof vi.fn>;
const call = (i: number) => fetchMock.mock.calls[i] as [string, { headers: Record<string, string> }];

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  useAuth.setState({ accessToken: null, refreshToken: null, user: null, supportSessionId: null, supportBusinessId: null } as never);
});
afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('creates one stable device id and sends it', async () => {
    const id = deviceId();
    expect(id).toMatch(/^[A-Za-z0-9_-]{12,64}$/);
    expect(deviceId()).toBe(id);
    fetchMock.mockResolvedValueOnce(json(200, { success: true, data: { ok: 1 } }));
    expect(await api.get('/api/x')).toEqual({ ok: 1 });
    expect(call(0)[1].headers['X-Device-Id']).toBe(id);
  });

  it('sends the bearer token and the support-session header', async () => {
    useAuth.setState({ accessToken: 'AT', supportSessionId: 'SS' } as never);
    fetchMock.mockResolvedValueOnce(json(200, { success: true, data: null }));
    await api.post('/api/y', { a: 1 });
    const h = call(0)[1].headers;
    expect(h.Authorization).toBe('Bearer AT');
    expect(h['X-Support-Session']).toBe('SS');
    expect(h['Content-Type']).toBe('application/json');
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    useAuth.setState({ accessToken: 'old', refreshToken: 'RT' } as never);
    fetchMock
      .mockResolvedValueOnce(json(401, { success: false, message: 'expired' }))
      .mockResolvedValueOnce(json(200, { success: true, data: { accessToken: 'new', refreshToken: 'RT2' } }))
      .mockResolvedValueOnce(json(200, { success: true, data: 'ok' }));
    expect(await api.get('/api/z')).toBe('ok');
    expect(call(1)[0]).toBe('/api/auth/refresh');
    expect(call(2)[1].headers.Authorization).toBe('Bearer new');
    expect(useAuth.getState().refreshToken).toBe('RT2');
  });

  it('signs out when the refresh fails', async () => {
    useAuth.setState({ accessToken: 'old', refreshToken: 'RT', user: { kind: 'admin' } } as never);
    fetchMock
      .mockResolvedValueOnce(json(401, { success: false, message: 'expired' }))
      .mockResolvedValueOnce(json(401, { success: false }));
    await expect(api.get('/api/z')).rejects.toBeInstanceOf(ApiError);
    expect(useAuth.getState().accessToken).toBeFalsy();
  });

  it('turns API errors and network failures into readable ApiErrors', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { success: false, message: 'Already in the queue', code: 'DUPLICATE', data: { accessToken: 't' } }));
    const e = await api.post('/api/j').catch((x) => x);
    expect(e).toMatchObject({ status: 409, message: 'Already in the queue', code: 'DUPLICATE', data: { accessToken: 't' } });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const n = await api.get('/api/k').catch((x) => x);
    expect(n).toMatchObject({ status: 0, code: 'NETWORK' });
  });
});
