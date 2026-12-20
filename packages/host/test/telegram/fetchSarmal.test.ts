import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AgHatasi, agMetniGizle, fetchSarmalOlustur, loopbackMi, TELEGRAM_HEDEF_ID } from '../../src/ag/fetchSarmal.js';

const SAHTE_BOT_TOKEN = '876543210:AAH_SAHTE_TEST_TOKEN_9876543210abcdef';
const SAHTE_COOLIFY_SIR = 'coolify-gizli-anahtar-99887766';

const acikSunucular: Server[] = [];

async function loopbackSunucuAc(): Promise<string> {
  const sunucu = createServer((_istek, yanit) => {
    yanit.writeHead(200, { 'content-type': 'application/json' });
    yanit.end(JSON.stringify({ ok: true }));
  });
  acikSunucular.push(sunucu);
  await new Promise<void>(coz => sunucu.listen(0, '127.0.0.1', () => coz()));
  const adres = sunucu.address() as AddressInfo;
  return `http://127.0.0.1:${adres.port}`;
}

afterEach(async () => {
  while (acikSunucular.length > 0) {
    const s = acikSunucular.pop()!;
    await new Promise<void>(coz => {
      s.close(() => coz());
      s.closeAllConnections();
    });
  }
});

describe('FetchSarmal', () => {
  it('izinsiz hosta yapılan fetch isteğini ağa çıkmadan reddeder', async () => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>();
    const sarmal = fetchSarmalOlustur({
      showcaseUrl: 'https://vitrin.ornek.example',
      coolifyPanelleri: [{ id: 'ana', url: 'https://coolify.ornek.example' }],
      fetchFn: sahteFetch,
    });

    await expect(sarmal.cagir('https://kotu.ornek.com/veri')).rejects.toThrow(AgHatasi);
    await expect(sarmal.cagir('https://kotu.ornek.com/veri')).rejects.toMatchObject({
      kod: 'IZINSIZ_HEDEF',
    });
    expect(sahteFetch).not.toHaveBeenCalled();
  });

  it('yapılandırmadaki izinli hedeflere (Telegram, showcase, Coolify) izin verir', async () => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{"ok":true}', { status: 200 }));
    const sarmal = fetchSarmalOlustur({
      showcaseUrl: 'https://vitrin.ornek.example/api',
      coolifyPanelleri: [{ id: 'ana', url: 'https://coolify.ornek.example' }],
      fetchFn: sahteFetch,
    });

    await sarmal.cagir(`https://api.telegram.org/bot${SAHTE_BOT_TOKEN}/getUpdates`, {
      sirHedefi: TELEGRAM_HEDEF_ID,
      urlSirlari: [SAHTE_BOT_TOKEN],
    });
    await sarmal.cagir('https://vitrin.ornek.example/api/health');
    await sarmal.cagir('https://coolify.ornek.example/api/v1/applications', {
      sirHedefi: 'coolify:ana',
      sirBasliklari: { Authorization: `Bearer ${SAHTE_COOLIFY_SIR}` },
    });

    expect(sahteFetch).toHaveBeenCalledTimes(3);
  });

  it('loopback hedefine sırsız isteğe izin verir, sır taşıyan isteği reddeder', async () => {
    const temelUrl = await loopbackSunucuAc();
    const sarmal = fetchSarmalOlustur();

    const yanit = await sarmal.cagir(`${temelUrl}/health`);
    expect(yanit.status).toBe(200);

    await expect(
      sarmal.cagir(`${temelUrl}/health`, {
        basliklar: { Authorization: 'Bearer gizli-loopback-siri-1234' },
      }),
    ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });

    await expect(
      sarmal.cagir(`${temelUrl}/bot${SAHTE_BOT_TOKEN}/getUpdates`),
    ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });

    await expect(
      sarmal.cagir('http://localhost:3456/api', {
        sirBasliklari: { 'X-Api-Key': 'gizli-anahtar-123456' },
      }),
    ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });
  });

  it('bir hedefin sırrının başka hedefe gönderilmesini engeller', async () => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>();
    const sarmal = fetchSarmalOlustur({
      showcaseUrl: 'https://vitrin.ornek.example',
      coolifyPanelleri: [{ id: 'ana', url: 'https://coolify.ornek.example' }],
      fetchFn: sahteFetch,
    });

    await expect(
      sarmal.cagir('https://vitrin.ornek.example/api', {
        sirHedefi: 'coolify:ana',
        sirBasliklari: { Authorization: `Bearer ${SAHTE_COOLIFY_SIR}` },
      }),
    ).rejects.toMatchObject({ kod: 'SIR_HEDEF_UYUMSUZ' });

    await expect(
      sarmal.cagir(`https://coolify.ornek.example/bot${SAHTE_BOT_TOKEN}/getMe`, {
        sirHedefi: TELEGRAM_HEDEF_ID,
        urlSirlari: [SAHTE_BOT_TOKEN],
      }),
    ).rejects.toMatchObject({ kod: 'SIR_HEDEF_UYUMSUZ' });

    expect(sahteFetch).not.toHaveBeenCalled();
  });

  it('testte temel URL sahte loopback sunucu olarak kaydedilebilir ve yalnız o hedefe sır gider', async () => {
    const temelUrl = await loopbackSunucuAc();
    const sarmal = fetchSarmalOlustur({
      hedefler: [{ id: TELEGRAM_HEDEF_ID, temelUrl, testLoopbackIzni: true }],
    });

    const yanit = await sarmal.cagir(`${temelUrl}/bot${SAHTE_BOT_TOKEN}/getUpdates`, {
      sirHedefi: TELEGRAM_HEDEF_ID,
      urlSirlari: [SAHTE_BOT_TOKEN],
    });
    expect(yanit.status).toBe(200);

    // Başka loopback portuna telegram sırrı yine gidemez.
    await expect(
      sarmal.cagir(`http://127.0.0.1:1/bot${SAHTE_BOT_TOKEN}/getUpdates`, {
        sirHedefi: TELEGRAM_HEDEF_ID,
        urlSirlari: [SAHTE_BOT_TOKEN],
      }),
    ).rejects.toMatchObject({ kod: 'SIR_HEDEF_UYUMSUZ' });
  });

  it('ağ hatalarında bot token ve sırları mesajdan gizler', async () => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>(async url => {
      throw new Error(`Bağlantı koptu: ${String(url)} Authorization: Bearer ${SAHTE_COOLIFY_SIR}`);
    });
    const sarmal = fetchSarmalOlustur({ fetchFn: sahteFetch });

    let yakalanan: Error | undefined;
    try {
      await sarmal.cagir(`https://api.telegram.org/bot${SAHTE_BOT_TOKEN}/getUpdates`, {
        sirHedefi: TELEGRAM_HEDEF_ID,
        urlSirlari: [SAHTE_BOT_TOKEN],
      });
    } catch (hata) {
      yakalanan = hata as Error;
    }

    expect(yakalanan).toBeInstanceOf(AgHatasi);
    expect(yakalanan?.message).not.toContain(SAHTE_BOT_TOKEN);
    expect(yakalanan?.message).not.toContain(SAHTE_COOLIFY_SIR);
    expect(yakalanan?.message).toContain('[GİZLİ:telegram]');
    expect(agMetniGizle(`/bot${SAHTE_BOT_TOKEN}/sendMessage`)).not.toContain(SAHTE_BOT_TOKEN);
  });

  const LOOPBACK_BICIMLERI = [
    'https://localhost.:8443',
    'https://LOCALHOST:8443',
    'https://sub.localhost:8443',
    'https://127.0.0.2:8443',
    'https://127.1:8443',
    'https://0.0.0.0:8443',
    'https://[::1]:8443',
    'https://[::]:8443',
    'https://[::ffff:127.0.0.1]:8443',
    'https://[0:0:0:0:0:ffff:7f00:1]:8443',
  ];

  it.each(LOOPBACK_BICIMLERI)('%s loopback sayılır: kayıtlı hedef ve sirHedefi ile bile sır gitmez', async adres => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>();
    const sarmal = fetchSarmalOlustur({
      coolifyPanelleri: [{ id: 'yerel', url: adres }],
      fetchFn: sahteFetch,
    });
    await expect(
      sarmal.cagir(`${adres}/api/v1/applications`, {
        sirHedefi: 'coolify:yerel',
        sirBasliklari: { Authorization: `Bearer ${SAHTE_COOLIFY_SIR}` },
      }),
    ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });
    await expect(
      sarmal.cagir(`${adres}/x`, { sirBasliklari: { Authorization: `Bearer ${SAHTE_COOLIFY_SIR}` } }),
    ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });
    expect(sahteFetch).not.toHaveBeenCalled();
  });

  it('loopbackMi loopback olmayan adresleri yanlışlıkla yutmaz', () => {
    for (const ad of ['8.8.8.8', '128.0.0.1', 'example.com', 'localhostx.com', 'notlocalhost', '[2001:db8::1]', '[::ffff:8.8.8.8]']) {
      expect(loopbackMi(ad), ad).toBe(false);
    }
  });

  it('loopback dışı hedefe şifresiz http reddedilir (kayıt ve istek)', async () => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>();
    expect(() => fetchSarmalOlustur({ coolifyPanelleri: [{ id: 'a', url: 'http://coolify.example.com' }] })).toThrow(AgHatasi);
    const sarmal = fetchSarmalOlustur({ fetchFn: sahteFetch });
    await expect(sarmal.cagir('http://api.telegram.org/x')).rejects.toMatchObject({ kod: 'IZINSIZ_HEDEF' });
    expect(sahteFetch).not.toHaveBeenCalled();
  });

  it('sabit listede olmayan sır başlıkları (X-Access-Token vb.) da sır sayılır', async () => {
    const sahteFetch = vi.fn<typeof globalThis.fetch>();
    const sarmal = fetchSarmalOlustur({
      coolifyPanelleri: [{ id: 'ana', url: 'https://coolify.ornek.example' }],
      fetchFn: sahteFetch,
    });
    await expect(
      sarmal.cagir('http://127.0.0.2:8080/x', { basliklar: { 'X-Access-Token': 'gizli-token-123456' } }),
    ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });
    await expect(
      sarmal.cagir('https://coolify.ornek.example/api', { basliklar: { 'X-Access-Token': 'gizli-token-123456' } }),
    ).rejects.toMatchObject({ kod: 'SIR_HEDEF_UYUMSUZ' });
    expect(sahteFetch).not.toHaveBeenCalled();
  });

  describe('DNS ile loopback adresine çözülen ad', () => {
    const SIR = { Authorization: `Bearer ${SAHTE_COOLIFY_SIR}` };

    it.each([['127.0.0.1'], ['::1'], ['::ffff:127.0.0.1'], ['93.184.216.34', '127.0.0.5']])(
      'çözülen adres %s: sır taşıyan istek ağa çıkmadan reddedilir',
      async (...adresler) => {
        const sahteFetch = vi.fn<typeof globalThis.fetch>();
        const sarmal = fetchSarmalOlustur({
          coolifyPanelleri: [{ id: 'ana', url: 'https://panel.meanval.test' }],
          fetchFn: sahteFetch,
          cozumleFn: async () => adresler,
        });
        await expect(
          sarmal.cagir('https://panel.meanval.test/api', { sirHedefi: 'coolify:ana', sirBasliklari: SIR }),
        ).rejects.toMatchObject({ kod: 'LOOPBACK_SIR_YASAK' });
        expect(sahteFetch).not.toHaveBeenCalled();
      },
    );

    it('genel adrese çözülen ad geçer; sırsız istek DNS denetimine takılmaz; çözümleme hatası güvenli reddedilir', async () => {
      const sahteFetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{}', { status: 200 }));
      const cozumle = vi.fn(async () => ['93.184.216.34']);
      const sarmal = fetchSarmalOlustur({
        coolifyPanelleri: [{ id: 'ana', url: 'https://panel.meanval.test' }],
        fetchFn: sahteFetch,
        cozumleFn: cozumle,
      });
      await sarmal.cagir('https://panel.meanval.test/api', { sirHedefi: 'coolify:ana', sirBasliklari: SIR });
      expect(sahteFetch).toHaveBeenCalledTimes(1);
      await sarmal.cagir('https://panel.meanval.test/api');
      expect(cozumle).toHaveBeenCalledTimes(1);

      const bozuk = fetchSarmalOlustur({
        coolifyPanelleri: [{ id: 'ana', url: 'https://panel.meanval.test' }],
        fetchFn: sahteFetch,
        cozumleFn: async () => { throw new Error('ENOTFOUND'); },
      });
      await expect(bozuk.cagir('https://panel.meanval.test/api', { sirHedefi: 'coolify:ana', sirBasliklari: SIR }))
        .rejects.toMatchObject({ kod: 'ISTEK_HATASI' });
      expect(sahteFetch).toHaveBeenCalledTimes(2);
    });
  });
});
