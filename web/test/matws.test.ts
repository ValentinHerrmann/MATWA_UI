// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { checkInstance, isUnreachable } from '../src/lib/matws';

const BASE = 'https://matws.example.org/';
const ok = () => Response.json({ status: 'success', statusText: null, availableAlgs: { Greedy: '' } });
afterEach(() => vi.unstubAllGlobals());

it('gives up on a hanging service within the budget for all attempts together', async () => {
  const fetchMock = vi.fn(
    (_url: URL, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error))),
  );
  vi.stubGlobal('fetch', fetchMock);
  const started = Date.now();
  const error = await checkInstance(BASE, 'x', 200).catch((e: unknown) => e);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(error).toMatchObject({ status: 0, message: 'MATWA did not respond in time' });
  expect(isUnreachable(error)).toBe(true);
});

it('still retries an occasional 502', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(ok()));
  expect(await checkInstance(BASE, 'x')).toEqual({ Greedy: '' });
});

it.each([
  [400, false],
  [413, false],
  [422, false],
  [403, true],
  [404, true],
  [429, true],
])('HTTP %i counts as an outage: %s', async (status, outage) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('', { status })));
  expect(isUnreachable(await checkInstance(BASE, 'x').catch((e: unknown) => e))).toBe(outage);
});

it('does not treat rejected data as an outage', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ status: 'failure', statusText: 'bad' })));
  expect(isUnreachable(await checkInstance(BASE, 'x').catch((e: unknown) => e))).toBe(false);
});
