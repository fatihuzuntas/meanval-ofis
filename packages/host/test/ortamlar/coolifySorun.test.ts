import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoolifyPaneliSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { AgHatasi } from '../../src/ag/fetchSarmal.js';
import { CoolifyPanelleri } from '../../src/ortamlar/coolify/paneller.js';
import { ortamlarServisiKur } from '../../src/ortamlar/coolify/servis.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

const TOKEN = 'SAHTE-SORUN-KANARYA-913';
const URL = 'https://panel.test';
const AYAR = m5Ayar({ ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: URL, sir: 'ofis.coolify.main' }] } });

type Davranis = 'tamam' | 'sunucu' | 'zaman' | 'ag' | 'hiz';

function kur(token: () => string | null = () => TOKEN) {
  const db = m5Db();
  let simdi = AN;
  let davranis: Davranis = 'tamam';
  const istekler: string[] = [];
  const p = new CoolifyPanelleri({
    db, etkin: () => AYAR, saat: () => simdi, sirOku: () => token(),
    fetchSarmalKur: () => ({
      hedefTemelUrl: () => URL,
      cagir: async (url) => {
        istekler.push(url);
        if (davranis === 'sunucu') return new Response('Bad Gateway', { status: 502 });
        if (davranis === 'hiz') return new Response('', { status: 429, headers: { 'retry-after': '300' } });
        if (davranis === 'zaman') throw new DOMException('The operation timed out.', 'TimeoutError');
        if (davranis === 'ag') throw new AgHatasi('ISTEK_HATASI', 'Ağ isteği başarısız');
        return url.endsWith('/version') ? new Response('v4.0.0') : Response.json([]);
      },
    }),
  });
  return {
    db, p, istekler,
    ileri: (ms: number) => { simdi += ms; },
    ayarla: (d: Davranis) => { davranis = d; },
  };
}

describe('Coolify erişim sorunu görünür ve elle Yenile yeniden dener', () => {
  it.each([
    ['sunucu', 'sunucu_hatasi', 502],
    ['zaman', 'zaman_asimi', null],
    ['ag', 'erisilemedi', null],
  ] as const)('%s hatasında neden görünür, elle Yenile hemen yeniden dener', async (d, neden, httpDurum) => {
    const k = kur();
    try {
      await k.p.tik(undefined, true);
      expect(k.p.durum()[0]).toMatchObject({ durum: 'incelendi', sorun: null });
      k.ayarla(d);
      k.ileri(61_000);
      await k.p.tik();
      const panel = k.p.durum()[0];
      expect(CoolifyPaneliSemasi.safeParse(panel).success).toBe(true);
      expect(panel).toMatchObject({ durum: 'incelendi', stale: true, sorun: { neden, httpDurum, zaman: AN + 61_000 } });

      const once = k.istekler.length;
      k.ileri(1000);
      await k.p.tik(undefined, true);
      expect(k.istekler.length).toBeGreaterThan(once);

      k.ayarla('tamam');
      k.ileri(1000);
      await k.p.tik(undefined, true);
      expect(k.p.durum()[0]).toMatchObject({ durum: 'incelendi', stale: false, sorun: null });
    } finally {
      k.db.kapat();
    }
  });

  it('hız sınırında neden görünür; sunucunun bekleme süresi elle Yenile ile de aşılmaz', async () => {
    const k = kur();
    try {
      k.ayarla('hiz');
      await k.p.tik(undefined, true);
      expect(k.p.durum()[0]).toMatchObject({ durum: 'incelenmedi', sorun: { neden: 'hiz_siniri', httpDurum: 429 } });
      const once = k.istekler.length;
      k.ileri(299_000);
      await k.p.tik(undefined, true);
      expect(k.istekler).toHaveLength(once);
      k.ileri(1000);
      await k.p.tik(undefined, true);
      expect(k.istekler.length).toBeGreaterThan(once);
    } finally {
      k.db.kapat();
    }
  });

  it('okuma anahtarı yoksa ağa çıkmadan "anahtar yok" nedeni görünür', async () => {
    const k = kur(() => null);
    try {
      await k.p.tik(undefined, true);
      expect(k.istekler).toEqual([]);
      expect(k.p.durum()[0]).toMatchObject({ durum: 'incelenmedi', sorun: { neden: 'anahtar_yok', httpDurum: null } });
    } finally {
      k.db.kapat();
    }
  });
});

describe('Hijyen taraması yapılandırma değişince boş kalmaz', () => {
  it('tarama sırasında yapılandırma yenilenirse rapor eski diye işaretlenir, boş bırakılmaz', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ofis-hijyen-'));
    const db = m5Db();
    try {
      // Her okuma yeni nesne döndürür (açılışta yapılandırmanın yeniden yüklenmesi gibi).
      const s = ortamlarServisiKur({ db, etkin: () => m5Ayar(), saat: () => AN, sirOku: () => null, hijyen: { home } });
      const yanit = await s.yenile();
      expect(yanit.hijyen.observedAt).toBe(AN);
      expect(yanit.hijyen.stale).toBe(true);
    } finally {
      db.kapat();
      await rm(home, { recursive: true, force: true });
    }
  });
});
