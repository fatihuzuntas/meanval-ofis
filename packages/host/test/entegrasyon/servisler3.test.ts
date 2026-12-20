// L2a uçtan uca: kalan servisler tek host'ta (M5 Şu An/ortamlar, M6 GM, M10 hesap, M11 rutin, MK1/MK3
// kapalı-güvenli yüz, sahne.yerlesim, bildirim.politikaKabul) gerçek `hostBaslat` + gerçek soket.
// Açılış ve arka plan tikleri süreç/ağ başlatmaz; yeni RPC'ler bilinmeyen_metod dönmez.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SahneYerlesimSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { acikYaml, baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

const surecler = vi.hoisted(() => ({ cagrilar: [] as string[] }));
vi.mock('node:child_process', async (orijinal) => {
  const m = await orijinal<typeof import('node:child_process')>();
  const say = <T>(ad: string, fn: T): T => ((...a: unknown[]) => {
    surecler.cagrilar.push(`${ad}:${String(a[0])}`);
    return (fn as (...x: unknown[]) => unknown)(...a);
  }) as T;
  return {
    ...m,
    spawn: say('spawn', m.spawn), spawnSync: say('spawnSync', m.spawnSync), exec: say('exec', m.exec),
    execFile: say('execFile', m.execFile), execFileSync: say('execFileSync', m.execFileSync),
    execSync: say('execSync', m.execSync), fork: say('fork', m.fork),
  };
});

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'os3-'));
  surecler.cagrilar.length = 0;
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

type Sonuc = Record<string, unknown>;
const hata = (r: Sonuc): string | undefined => (r['hata'] as { kod?: string } | undefined)?.kod;

describe('L2a: kalan servisler tek host’ta', () => {
  it('yeni RPC yüzü kayıtlı; açılış + onay + tikler süreç ve ek ağ başlatmaz', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const s = sahteleriKur();
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const cagir = await baglan(host, temizlik);
    // D6 yapilandirma.ts:99: onay bandı kartı bekleyen değişiklikleri ve hedeflerini görür.
    const bant = await cagir('config.yenidenYukle', {});
    const degisiklikler = (bant['result'] as { degisiklikler: { yol: string; kategori: string; hedef: string | null }[] }).degisiklikler;
    expect(degisiklikler).toContainEqual(expect.objectContaining({ yol: 'crm.url', kategori: 'sir_hedefi', hedef: 'https://showcase.example' }));
    await ilkKurulumuOnayla(cagir);
    await vi.waitFor(() => expect(s.fetch).toHaveBeenCalledTimes(1));
    await new Promise((coz) => setTimeout(coz, 150));
    // Yalnız finans GET'i; Coolify paneli yok, rutin yok, koşu yok → Şu An tiki ps çalıştırmaz.
    expect(surecler.cagrilar).toEqual([]);
    expect(s.fetch).toHaveBeenCalledTimes(1);

    expect(await cagir('rutin.liste', {})).toMatchObject({ ok: true, result: { rutinler: [] } });
    const sahne = await cagir('sahne.yerlesim', {});
    expect(sahne).toMatchObject({ ok: true, result: { kayitModu: false, calisiyor: [] } });
    const girdi = (sahne['result'] as { girdi: { kurumlar: { id: string }[]; projeler: { id: string }[] } }).girdi;
    expect(girdi.kurumlar.map((x) => x.id)).toEqual(['meanval', 'kisisel']);
    expect(girdi.projeler.map((x) => x.id)).toEqual(['crm-vitrin']);
    expect(hata(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' }))).toBe('politika_yok');
    expect(hata(await cagir('takvim.liste', {}))).toBe('takvim_kapali');
    // W9a: gerçek MK katmanı bağlı; modül kapalıyken `finans_kapali` (eski saplama `kasa_kilitli` dönerdi).
    expect(hata(await cagir('kfinans.liste', { baslangic: '2026-11-01', bitis: '2026-11-30' }))).toBe('finans_kapali');
    expect(hata(await cagir('not.liste', {}))).toBe('notlar_kapali');
    // Uzlaştırma listeleri kayıtlı (D8 uzlastirma.ts:128).
    expect(await cagir('onay.liste', {})).toMatchObject({ ok: true, result: { onaylar: [] } });
    expect(await cagir('eylem.liste', {})).toMatchObject({ ok: true, result: { eylemler: [] } });
    expect(await cagir('gorev.liste', {})).toMatchObject({ ok: true, result: { gorevler: [] } });
    expect(hata(await cagir('calisan.liste', {}))).not.toBe('bilinmeyen_metod');
    expect(hata(await cagir('hesap.kaldir', { hesapId: 'claude-yok' }))).not.toBe('bilinmeyen_metod');
    expect(hata(await cagir('gm.planOnayla', { gorevId: 'yok', onay: true }))).not.toBe('bilinmeyen_metod');
    // Hâlâ hiçbir sağlayıcı/gh/security/ps süreci ve ek ağ yok.
    expect(surecler.cagrilar).toEqual([]);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.query).not.toHaveBeenCalled();

    // Elle RPC'ler: Şu An (salt-okur ps) ve ortamlar (panel yok → ağ yok).
    expect(await cagir('simdi.durum', {})).toMatchObject({ ok: true, result: { employees: [] } });
    expect(await cagir('ortam.yenile', {})).toMatchObject({ ok: true, result: { coolify: [] } });
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(surecler.cagrilar.filter((c) => /claude|codex|agy|:gh$|security/.test(c))).toEqual([]);
  });

  it('Kime seçiliyken gm.planla router çağrısı yapmaz (0 Haiku)', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const s = sahteleriKur();
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    const r = await cagir('gm.planla', { prompt: 'Teklif metnini gözden geçir', calisanId: 'is-kabul' });
    expect(r).toMatchObject({ ok: true, result: { tur: 'gorev', kaynak: 'kime', routerCagrisi: 0 } });
    expect(host.servisler.gm.cagriSayisi).toBe(0);
    // Kapanmadan önce koşu bitsin (LEAD'E NOT: motor.durdur süren #yurut'u beklemiyor, L2b motor.ts).
    const gorevId = (r['result'] as { gorevId: string }).gorevId;
    await vi.waitFor(() => {
      const d = dbAc(host.yollar.ofisDb);
      try {
        expect(d.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId)?.status).not.toBe('suruyor');
      } finally {
        d.kapat();
      }
    }, { timeout: 5000 });
  });

  it('sahne yeni alanları taşır, kayıt modunda kişisel kurumu ve amblemleri çıkarır', async () => {
    // Yardımcının `proje` klasör adı sözlükte kalır: sahne alan adları ve enum değerleri bozulmamalı.
    const k = await kurulumHazirla(kok, (p) => acikYaml(p)
      .replace('meanval: {ad: Meanval}', 'meanval: {ad: Meanval, prestijli: true, amblem: ark}')
      .replace('  - {id: satis, ad: Satış}', [
        '  - {id: satis, ad: Satış}',
        '  - {id: ev, ad: Ev, kurum: kisisel}',
        '  - {id: proje-ortak, ad: Proje Odası, tur: ortak-proje}',
      ].join('\n')));
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    const normal = SahneYerlesimSonucuSemasi.parse((await cagir('sahne.yerlesim', {}))['result']);
    expect(normal.girdi.kurumlar).toStrictEqual([
      { id: 'meanval', ad: 'Meanval', prestijli: true, amblem: 'ark' }, { id: 'kisisel', ad: 'Kişisel' },
    ]);
    // YAML'da yönetim çalışanı yok: sahne GM'siz kalmaz (W9a madde 3).
    expect(normal.girdi.odalar.map((o) => o.id)).toEqual(['yonetim', 'satis', 'ev', 'proje-ortak']);
    expect(normal.girdi.odalar.at(-1)).toStrictEqual({ id: 'proje-ortak', ad: 'Proje Odası', tur: 'ortak-proje' });
    host.sunucu.kayitModu.ayarla(true);
    const r = await cagir('sahne.yerlesim', {});
    expect(r).toMatchObject({ ok: true, result: { kayitModu: true } });
    const g = SahneYerlesimSonucuSemasi.parse(r['result']).girdi;
    // Kimlikler de takma adla süzülür; kişisel kurum ve odası hiç yoktur (GM odası kalır).
    expect(g.kurumlar).toHaveLength(1);
    expect(g.kurumlar[0]?.prestijli).toBe(true);
    expect(g.kurumlar[0]).not.toHaveProperty('amblem');
    // Sözlükte tam karşılığı olmayan oda kimlikleri nötr opak ad alır; `tur` enum değeri bozulmaz.
    expect(g.odalar.map((o) => o.id)).toEqual(['oda-1', 'oda-2', 'oda-3']);
    expect(JSON.stringify(g.odalar)).not.toMatch(/yonetim|satis|proje-ortak|Proje 1-ortak/);
    expect(g.odalar.at(-1)?.tur).toBe('ortak-proje');
    expect(JSON.stringify(r)).not.toMatch(/Kişisel|ark/);
  });
});

describe('bildirim.politikaKabul (lead kararı a)', () => {
  const telegram = 'telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, olaylar: [payment_due]}';
  const sirler: Record<string, string> = { 'ofis.telegram.sohbet': '123456', 'ofis.telegram.bot': '1:sahte' };

  it('önizleme alıcıyı takma etiketle gösterir; kabul policy_accepted yazar; değişen özet reddedilir', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p, telegram));
    const sec = hostSecenekleri(k, sahteleriKur());
    const host = await hostAc({ ...sec, servis: { ...sec.servis, telegramAcik: true, sirOku: (ad) => sirler[ad] ?? null } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);

    const on = await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' });
    expect(on).toMatchObject({
      ok: true, result: { kanal: 'telegram', alici: 'Telegram sohbeti ••3456', olaylar: ['payment_due'], ucuncuTaraf: true, kabul: null },
    });
    expect(JSON.stringify(on)).not.toContain('123456');
    const configHash = (on['result'] as { configHash: string }).configHash;
    expect(hata(await cagir('bildirim.politikaKabul', {
      kanal: 'telegram', karar: 'kabul', configHash: Array(4).fill('a'.repeat(16)).join('-'), olaylar: ['payment_due'],
    }))).toBe('politika_degisti');
    expect(hata(await cagir('bildirim.politikaKabul', {
      kanal: 'telegram', karar: 'kabul', configHash, olaylar: ['gunluk_ozet'],
    }))).toBe('politika_degisti');

    const kabul = await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'kabul', configHash, olaylar: ['payment_due'] });
    expect(kabul).toMatchObject({ ok: true, result: { kabul: { revizyon: expect.any(String) } } });
    expect(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' }))
      .toMatchObject({ ok: true, result: { kabul: { revizyon: (kabul['result'] as { kabul: { revizyon: string } }).kabul.revizyon } } });
    expect(await cagir('bildirim.politikaKabul', { kanal: 'mac', karar: 'onizle' })).toMatchObject({
      ok: true, result: { olaylar: ['payment_due', 'service_expiring', 'bill_due'], kabul: null },
    });
    expect(host.servisler.bildirim.politika.izin('telegram', 'payment_due')).not.toBeNull();

    await host.kapat();
    const db = dbAc(host.yollar.ofisDb);
    try {
      const olaylar = db.all<{ payload: string }>("SELECT payload FROM event WHERE type = 'notification.policy_accepted'");
      expect(olaylar).toHaveLength(1);
      expect(olaylar[0]?.payload).not.toContain('123456');
    } finally {
      db.kapat();
    }
  });

  it('D7 politika.ts:62: kart gösterildikten sonra Keychain alıcısı değişirse kabul reddedilir', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p, telegram));
    const sec = hostSecenekleri(k, sahteleriKur());
    const yerel = { ...sirler };
    const host = await hostAc({ ...sec, servis: { ...sec.servis, telegramAcik: true, sirOku: (ad) => yerel[ad] ?? null } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    const on = await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' });
    const configHash = (on['result'] as { configHash: string }).configHash;
    yerel['ofis.telegram.sohbet'] = '987654';
    expect(hata(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'kabul', configHash, olaylar: ['payment_due'] })))
      .toBe('politika_degisti');
    expect(host.servisler.bildirim.politika.izin('telegram', 'payment_due')).toBeNull();
    const yeni = await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' });
    expect(yeni).toMatchObject({ ok: true, result: { alici: 'Telegram sohbeti ••7654' } });
  });

  it('sohbet sırrı yoksa kabul edilemez (alici_yok)', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p, telegram));
    const sec = hostSecenekleri(k, sahteleriKur());
    const host = await hostAc({ ...sec, servis: { ...sec.servis, telegramAcik: true } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    expect(hata(await cagir('bildirim.politikaKabul', { kanal: 'telegram', karar: 'onizle' }))).toBe('alici_yok');
  });
});
