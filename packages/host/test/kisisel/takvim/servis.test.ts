import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takvimDeposuKur } from '../../../src/kisisel/takvim/depo.js';
import { eventKitCalistiriciKur, eventKitTakvimOku } from '../../../src/kisisel/takvim/eventkit.js';
import { takvimServisiKur, type TakvimServisi } from '../../../src/kisisel/takvim/servis.js';
import {
  ERISIM_KANARYA, googleKur, kasaErisimiKur, SahteEventKit, tarayiciDonusu, YENILEME_KANARYA, type GoogleKurulumu,
} from './kurulum.js';

const BUGUN = '2026-11-23';
const BASLA = Date.parse('2026-11-23T06:00:00Z'); // İstanbul 09:00
const DK = 60_000;

let dizin: string;
let an: number;
let ek: SahteEventKit;
let g: GoogleKurulumu;
let kasa: ReturnType<typeof kasaErisimiKur>;
let macAcik: boolean;
let loglar: string[];
let servis: TakvimServisi;

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'takvim-'));
  an = BASLA;
  ek = new SahteEventKit();
  macAcik = true;
  loglar = [];
  g = await googleKur(() => an);
  kasa = kasaErisimiKur(join(dizin, 'kisisel.db'));
  servis = takvimServisiKur({
    kasa: () => kasa, ayar: () => ({ etkin: true }), eventKit: ek.calistir, macAcikMi: () => macAcik,
    google: { oauth: g.oauth, api: g.api, sirlar: g.sirlar }, simdi: () => an, log: s => loglar.push(s),
  });
});

afterEach(async () => {
  await servis.kapat();
  kasa.db.kapat();
  await g.sahte.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

async function googleBagla(): Promise<string> {
  const { url } = await servis.googleBaglan();
  await tarayiciDonusu(url);
  await vi.waitFor(() => expect(servis.liste().google.baglantilar).toHaveLength(1));
  const id = servis.liste().google.baglantilar[0]?.id ?? '';
  await servis.yenile();
  return id;
}

const depo = () => takvimDeposuKur(() => kasa);
const kaynakId = (tur: 'eventkit' | 'google', icerik: 'takvim' | 'gorev' = 'takvim') =>
  servis.liste().kaynaklar.find(k => k.tur === tur && k.icerik === icerik)?.id ?? '';

describe('EventKit (Mac Takvim, öncelikli)', () => {
  it('izin reddedilince "izin_yok" görünür, çökme yok', async () => {
    ek.durum = 'izin_yok';
    await expect(servis.yenile()).resolves.toBeDefined();
    const l = servis.liste();
    expect(l.mac).toEqual({ takvim: 'izin_yok', animsatici: 'izin_yok' });
    expect(l.olaylar).toEqual([]);
  });

  it('uygulama kapalıyken yardımcı çağrılmaz (S10: TCC sorumlusu app olmalı)', async () => {
    macAcik = false;
    await servis.yenile();
    expect(ek.cagrilar).toEqual([]);
    expect(await servis.izinIste('takvim')).toBe('uygulama_kapali');
  });

  it('tüm-gün kaydı gece yarısında önceki güne düşmez', async () => {
    ek.olaylar = [{
      takvimId: 'ek-is', id: 'tg', baslik: 'Bayram', tumGun: true, iptal: false,
      baslangic: '2026-11-23T21:00:00Z', bitis: '2026-11-24T20:59:59Z', baslangicGun: '2026-11-24', bitisGun: '2026-11-25',
    }];
    await servis.yenile();
    const olay = servis.liste().olaylar[0];
    expect(olay).toMatchObject({ tumGun: true, baslangicGun: '2026-11-24', bitisGun: '2026-11-25' });
    expect(servis.ozetBlogu(BUGUN, false)).toBeNull();
    expect(servis.ozetBlogu('2026-11-24', false)).toBe('Takvim\n• Tüm gün');
    expect(servis.ozetBlogu('2026-11-25', false)).toBeNull();
  });

  it('anımsatıcılar görev olarak okunur; tamamlanan düşer', async () => {
    ek.animsaticilar = [
      { listeId: 'ek-liste', id: 'a1', baslik: 'İlaç al', tamamlandi: false, vadeGun: BUGUN },
      { listeId: 'ek-liste', id: 'a2', baslik: 'Bitti', tamamlandi: true },
    ];
    await servis.yenile();
    expect(servis.liste().gorevler.map(t => t.baslik.deger)).toEqual(['İlaç al']);
  });

  it('gerçek execFile yolu: yardımcı yoksa "hata", izin yoksa "izin_yok"', async () => {
    const betik = join(dizin, 'ofis-mac');
    writeFileSync(betik, '#!/bin/sh\necho \'{"surum":1,"durum":"izin_yok"}\'\n');
    chmodSync(betik, 0o755);
    expect((await eventKitTakvimOku(eventKitCalistiriciKur(betik), 14)).durum).toBe('izin_yok');
    expect((await eventKitTakvimOku(eventKitCalistiriciKur(join(dizin, 'yok')), 14)).durum).toBe('hata');
  });
});

describe('tek mantıksal takvim, iki yol (karar 5)', () => {
  it('Mac izni gidip gelirken taşınan oluşum her aşamada bir kez ve güncel saatinde görünür', async () => {
    const ozgun = '2026-11-23T07:00:00Z';
    const macOlayi = (saat: string) => ({
      takvimId: 'ek-is', id: 'seri', baslik: 'Haftalık', tumGun: false, iptal: false, icalUid: 'uid-seri',
      baslangic: saat, bitis: saat.replace(/T(\d\d)/, (_m, h: string) => `T${String(Number(h) + 1).padStart(2, '0')}`), ozgunBaslangic: ozgun,
    });
    const googleOlayi = (saat: string) => ({
      id: 'seri_20261123T070000Z', recurringEventId: 'seri', iCalUID: 'uid-seri', summary: 'Haftalık',
      originalStartTime: { dateTime: ozgun }, start: { dateTime: saat }, end: { dateTime: saat.replace('T0', 'T1') },
    });
    ek.olaylar = [macOlayi(ozgun)];
    g.sahte.olaylar.set('primary', [googleOlayi(ozgun)]);
    await googleBagla();
    for (const id of [kaynakId('eventkit'), kaynakId('google')]) {
      servis.kaynakAyarla({ id, sinif: 'ozel', telegramGorunumu: 'saat', mantiksalId: 'is' });
    }
    const gorunen = () => servis.liste().olaylar.filter(o => o.baslik.deger === 'Haftalık');

    an += 15 * DK;
    const once = g.sahte.istekler.length;
    await servis.yenile();
    expect(g.sahte.istekler.slice(once).some(i => i.yol.includes('/events'))).toBe(false); // Mac sağlıklı: Google çekilmez
    expect(gorunen()).toMatchObject([{ rozet: 'mac', baslangic: Date.parse(ozgun) }]);

    // 1) Mac izni kaldırılır, 2) Google'da oluşum taşınır.
    ek.durum = 'izin_yok';
    g.sahte.degisenler.set('primary', [googleOlayi('2026-11-23T09:00:00Z')]);
    an += 15 * DK;
    await servis.yenile();
    expect(gorunen()).toMatchObject([{ rozet: 'google_yedek', baslangic: Date.parse('2026-11-23T09:00:00Z') }]);
    expect(servis.ozetBlogu(BUGUN, false)).toBe('Takvim\n• 12:00');

    // 3) Mac izni geri verilir (Mac Takvim de taşınmış oluşumu görür).
    ek.durum = 'tamam';
    ek.olaylar = [macOlayi('2026-11-23T09:00:00Z')];
    an += 15 * DK;
    await servis.yenile();
    expect(gorunen()).toMatchObject([{ rozet: 'mac', baslangic: Date.parse('2026-11-23T09:00:00Z') }]);
    expect(servis.ozetBlogu(BUGUN, false)).toBe('Takvim\n• 12:00');
  });
});

describe('Google (doğrudan) ve sır kuralları', () => {
  it('jeton DB, log ve IPC sonucunda yok; tüm-gün Google kaydı kaymaz; görevler okunur', async () => {
    g.sahte.olaylar.set('primary', [
      { id: 'ag', summary: 'Tatil', start: { date: '2026-11-24' }, end: { date: '2026-11-25' } },
      { id: 'iptal', status: 'cancelled' },
    ]);
    g.sahte.gorevler = [{ id: 't1', title: 'Fatura öde', due: '2026-11-25T00:00:00.000Z', status: 'needsAction' }];
    await googleBagla();
    const l = servis.liste();
    expect(l.olaylar).toMatchObject([{ tumGun: true, baslangicGun: '2026-11-24', rozet: 'google' }]);
    expect(l.gorevler.find(t => t.baslik.deger === 'Fatura öde')?.vadeGun).toBe('2026-11-25');
    expect(g.sirlar.jetonlar.size).toBe(1);
    kasa.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const dosyalar = ['kisisel.db', 'kisisel.db-wal'].map(f => join(dizin, f)).filter(existsSync);
    for (const kanarya of [ERISIM_KANARYA, YENILEME_KANARYA]) {
      for (const f of dosyalar) expect(readFileSync(f).includes(Buffer.from(kanarya))).toBe(false);
      expect(JSON.stringify(servis.liste())).not.toContain(kanarya);
      expect(loglar.join('\n')).not.toContain(kanarya);
      expect(JSON.stringify(process.env)).not.toContain(kanarya);
    }
    expect(readFileSync(join(dizin, 'kisisel.db')).includes(Buffer.from('Tatil'))).toBe(false);
  });

  it('410 Gone sonrası tam senkronla olay sayısı değişmez', async () => {
    g.sahte.olaylar.set('primary', [
      { id: 'a', summary: 'A', start: { dateTime: '2026-11-23T10:00:00Z' }, end: { dateTime: '2026-11-23T11:00:00Z' } },
      { id: 'b', summary: 'B', start: { dateTime: '2026-11-24T10:00:00Z' }, end: { dateTime: '2026-11-24T11:00:00Z' } },
    ]);
    ek.durum = 'izin_yok';
    await googleBagla();
    const id = kaynakId('google');
    const once = depo().olaySayisi(id);
    expect(once).toBe(2);
    g.sahte.gone = true;
    an += 15 * DK;
    await servis.yenile();
    expect(g.sahte.gone).toBe(false);
    expect(depo().olaySayisi(id)).toBe(once);
  });

  it('410 sonrası tam indirme kesilince eski olaylar ve jeton korunur', async () => {
    const olay = { id: 'a', summary: 'A', start: { dateTime: '2026-11-23T10:00:00Z' }, end: { dateTime: '2026-11-23T11:00:00Z' } };
    g.sahte.olaylar.set('primary', [olay]);
    ek.durum = 'izin_yok';
    await googleBagla();
    const id = kaynakId('google');
    const jeton = () => depo().kaynaklar().find(k => k.id === id)?.veri.syncToken;
    const once = jeton();
    expect(once).toBeDefined();
    g.sahte.gone = true;
    g.sahte.tamSenkronHatasi = true;
    an += 15 * DK;
    await servis.yenile();
    expect(servis.liste()).toMatchObject({ eski: true, olaylar: [{ baslik: { deger: 'A' } }] });
    expect(jeton()).toBe(once);
    g.sahte.tamSenkronHatasi = false;
    g.sahte.gone = true;
    g.sahte.olaylar.set('primary', [{ ...olay, summary: 'B' }]);
    await servis.yenile();
    expect(servis.liste()).toMatchObject({ eski: false, olaylar: [{ baslik: { deger: 'B' } }] });
    expect(jeton()).not.toBe(once);
  });

  it('ağ yokken son veri "eski" etiketiyle görünür; bağlantı kaldırılınca jeton ve önbellek silinir', async () => {
    g.sahte.olaylar.set('primary', [
      { id: 'a', summary: 'A', start: { dateTime: '2026-11-23T10:00:00Z' }, end: { dateTime: '2026-11-23T11:00:00Z' } },
    ]);
    macAcik = false;
    const baglanti = await googleBagla();
    expect(servis.liste().eski).toBe(false);
    g.sahte.agYok = true;
    an += 15 * DK;
    await servis.yenile();
    const l = servis.liste();
    expect(l.eski).toBe(true);
    expect(l.olaylar).toHaveLength(1);

    expect(servis.googleKaldir(baglanti)).toBe(true);
    expect(g.sirlar.jetonlar.size).toBe(0);
    expect(kasa.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM calendar_event')?.n).toBe(0);
    expect(servis.liste().kaynaklar).toEqual([]);
  });

  it('geçersiz yenileme jetonu "yeniden bağlan" durumuna geçirir', async () => {
    g.sahte.erisimSuresiSn = 1;
    await googleBagla();
    g.sahte.yenilemeGecersiz = true;
    an += 15 * DK;
    await servis.yenile();
    expect(servis.liste().google.baglantilar[0]?.durum).toBe('yeniden_baglan');
  });

  it('aynı Google hesabı bağlantı ve kaynak kimliklerini koruyarak yenilenir', async () => {
    const id = await googleBagla();
    const kaynak = kaynakId('google');
    servis.kaynakAyarla({ id: kaynak, sinif: 'saglik', telegramGorunumu: 'sayi', mantiksalId: 'takvim-1' });
    depo().baglantiDurum(id, 'yeniden_baglan');
    g.sahte.yenilemeJetonu = '1//SAHTE-YENI-JETON';
    const { url } = await servis.googleBaglan(id);
    await tarayiciDonusu(url);
    await vi.waitFor(() => expect(servis.liste().google.baglantilar).toEqual([{ id, durum: 'bagli', yazma: true }]));
    await servis.yenile();
    expect([...g.sirlar.jetonlar]).toEqual([[id, g.sahte.yenilemeJetonu]]);
    expect(servis.liste().kaynaklar).toContainEqual(expect.objectContaining({
      id: kaynak, sinif: 'saglik', telegramGorunumu: 'sayi', mantiksalId: 'takvim-1', durum: 'tamam',
    }));
  });

  it('paylaşılan eski takvim listede olsa bile farklı Google hesabı mevcut bağlantıyı değiştiremez', async () => {
    const id = await googleBagla();
    const kaynak = kaynakId('google');
    depo().baglantiDurum(id, 'yeniden_baglan');
    g.sahte.takvimler = [
      { id: 'baska-birincil', summary: 'Aynı görünen ad', primary: true },
      { id: 'primary', summary: 'Paylaşılan önceki takvim', primary: false },
    ];
    g.sahte.yenilemeJetonu = '1//SAHTE-BASKA-HESAP';
    const { url } = await servis.googleBaglan(id);
    await tarayiciDonusu(url);
    await vi.waitFor(() => expect(servis.liste().google).toMatchObject({ akis: 'yok', akisHatasi: 'hesap_eslesmedi' }));
    expect(servis.liste().google.baglantilar).toEqual([{ id, durum: 'yeniden_baglan', yazma: true }]);
    expect(kaynakId('google')).toBe(kaynak);
    expect([...g.sirlar.jetonlar]).toEqual([[id, YENILEME_KANARYA]]);
    expect(loglar.join(' ')).not.toContain('baska-birincil');
  });
});

describe('sınıf: sağlık takvimi', () => {
  it('başlık seçilemez; başlık kanaryası özette yok', async () => {
    ek.olaylar = [{
      takvimId: 'ek-is', id: 'd', baslik: 'KANARYA-DOKTOR', tumGun: false, iptal: false,
      baslangic: '2026-11-23T11:00:00Z', bitis: '2026-11-23T11:30:00Z',
    }];
    await servis.yenile();
    const id = kaynakId('eventkit');
    expect(() => servis.kaynakAyarla({ id, sinif: 'saglik', telegramGorunumu: 'baslik', mantiksalId: null })).toThrow();
    expect(() => kasa.db.run("UPDATE calendar_source SET sinif = 'saglik', telegram_view = 'baslik' WHERE id = ?", id)).toThrow();
    servis.kaynakAyarla({ id, sinif: 'ozel', telegramGorunumu: 'baslik', mantiksalId: null });
    expect(servis.ozetBlogu(BUGUN, false)).toBe('Takvim\n• 14:00 · KANARYA-DOKTOR');
    expect(servis.ozetBlogu(BUGUN, true)).toBe('Takvim\n• 1 etkinlik');
    servis.kaynakAyarla({ id, sinif: 'saglik', telegramGorunumu: 'saat', mantiksalId: null });
    expect(servis.ozetBlogu(BUGUN, false)).not.toContain('KANARYA');
    expect(servis.liste().olaylar[0]?.baslik).toEqual({ sinif: 'saglik', deger: 'KANARYA-DOKTOR' });
  });

  it('tik 15 dakikada bir yeniler; modül kapalıysa hiçbir şey yapmaz', async () => {
    await servis.tik(an);
    await servis.tik(an + 5 * DK);
    expect(ek.cagrilar.filter(c => c[0] === 'takvim')).toHaveLength(1);
    await servis.tik(an + 15 * DK);
    expect(ek.cagrilar.filter(c => c[0] === 'takvim')).toHaveLength(2);
    const kapali = takvimServisiKur({ kasa: () => kasa, ayar: () => ({ etkin: false }), eventKit: ek.calistir, macAcikMi: () => true });
    await kapali.tik(an);
    expect(ek.cagrilar.filter(c => c[0] === 'takvim')).toHaveLength(2);
    expect(kapali.ozetBlogu(BUGUN, false)).toBeNull();
  });
});
