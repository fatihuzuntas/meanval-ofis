import { expect, it, vi } from 'vitest';
import { GoogleApi } from '../../src/google/api.js';
import type { FetchSarmal } from '../../src/ag/fetchSarmal.js';

it('tarihsiz görevler için dueMax olmadan sayfaları okur', async () => {
  const cagir = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('pageToken=')
    ? { items: [{ id: 'tarihsiz' }] } : { items: [{ id: 'vadeli', due: '2026-11-23T00:00:00Z' }], nextPageToken: 'iki' })));
  const ag = { cagir, hedefTemelUrl: () => 'https://tasks.example' } as unknown as FetchSarmal;
  const api = new GoogleApi(ag, { erisimJetonu: async () => 'token', unut: () => undefined });
  expect((await api.gorevler('baglanti', 'liste')).map(g => g.id)).toEqual(['vadeli', 'tarihsiz']);
  expect(cagir).toHaveBeenCalledTimes(2);
  for (const [url] of cagir.mock.calls) expect(new URL(url).searchParams.has('dueMax')).toBe(false);
});
