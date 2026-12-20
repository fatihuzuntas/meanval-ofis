// Cep Google görevleri: Bugün paketinde opak `g:` kimliği, `gorev.tamamla` (idempotent, kurtarılabilir) ve
// `gorev.ekle` (`@default` listesi, kurtarılamaz). Gerçek takvim servisi + sahte Google (yalnız 127.0.0.1).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BugunPaketYukuSemasi, kimlikUret, type TelYuk } from '@ofis/mobil-protokol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { GoogleHatasi } from '../../src/google/oauth.js';
import type { Kasa } from '../../src/kisisel/kasa.js';
import { takvimServisiKur, type TakvimServisi } from '../../src/kisisel/takvim/servis.js';
import { kimlikCeviriciKur } from '../../src/mobil/anliklar.js';
import { BugunKaynagi } from '../../src/mobil/bugun.js';
import { dagiticiKur } from '../../src/mobil/dagit.js';
import type { MobilDepo } from '../../src/mobil/depo.js';
import { KURTARILABILIR, type IslemBaglami } from '../../src/mobil/gelen.js';
import { googleGorevKimligi } from '../../src/mobil/gorevler.js';
import { googleKur, kasaErisimiKur, SahteEventKit, tarayiciDonusu, type GoogleKurulumu } from '../kisisel/takvim/kurulum.js';

const BASLA = Date.parse('2026-11-23T06:00:00Z');
const BAGLAM: IslemBaglami = { cihazId: 'c', zaman: BASLA, cevrimdisi: false };

let dizin: string;
let g: GoogleKurulumu;
let kasa: ReturnType<typeof kasaErisimiKur>;
let servis: TakvimServisi;
let takvim: TakvimServisi | null;
let kasaAcik: boolean;
let bugun: BugunKaynagi;

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'cep-gorev-'));
  g = await googleKur(() => BASLA);
  g.sahte.saat = () => BASLA;
  g.sahte.gorevListeleri = [{ id: 'gl-1', title: 'Bir' }, { id: 'gl-2', title: 'İki' }];
  g.sahte.varsayilanListe = 'gl-2';
  g.sahte.gorevler = [
    { id: 't1', title: 'Fatura öde', status: 'needsAction', due: '2026-11-23T00:00:00.000Z' },
    { id: 'bitti', title: 'Bugün biten', status: 'completed', completed: new Date(BASLA - 60_000).toISOString() },
  ];
  kasa = kasaErisimiKur(join(dizin, 'k.db'));
  const ek = new SahteEventKit();
  ek.animsaticilar = [{ listeId: 'ek-liste', id: 'a1', baslik: 'Apple işi', tamamlandi: false }];
  servis = takvimServisiKur({
    kasa: () => kasa, ayar: () => ({ etkin: true }), eventKit: ek.calistir, macAcikMi: () => true,
    google: { oauth: g.oauth, api: g.api, sirlar: g.sirlar }, simdi: () => BASLA,
  });
  const { url } = await servis.googleBaglan();
  await tarayiciDonusu(url);
  await vi.waitFor(() => expect(servis.liste().google.baglantilar).toHaveLength(1));
  await servis.yenile();
  takvim = servis;
  kasaAcik = true;
  bugun = new BugunKaynagi({
    depo: {} as MobilDepo, kasa: () => ({ durum: kasaAcik ? 'acik' : 'kilitli' }) as unknown as Kasa, etkin: () => null,
    kayitModu: { acik: false, rev: 1 }, kimlik: kimlikCeviriciKur(new KayitModu()), hatirlatma: () => null, notlar: () => null,
    // Eski Cep paketi (ayrıntısız) davranışı; ayrıntılı paket aşağıda gorevAyrinti: true ile.
    takvim: () => takvim, rutin: () => null, vadeler: () => [], saat: () => BASLA, gorevAyrinti: false,
  });
});

afterEach(async () => {
  await servis.kapat();
  kasa.db.kapat();
  await g.sahte.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

const paket = () => bugun.paket('c', { isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0 });
const kaynakId = (ad: string) => servis.liste().kaynaklar.find(k => k.tur === 'google' && k.ad.deger.endsWith(ad))?.id ?? '';
const yazimlar = (yontem: string) => g.sahte.istekler.filter(i => i.yontem === yontem && i.yol.startsWith('/tasks/'));
const tamamla = (gorevId: string): Extract<TelYuk, { tur: 'gorev.tamamla' }> => ({ tur: 'gorev.tamamla', islemId: kimlikUret(), gorevId });

describe('Bugün paketi', () => {
  it('Google görevi opak g: kimliği ve tamamlanabilir; bugün biten gitmez; Apple değişmez', () => {
    const p = BugunPaketYukuSemasi.parse(paket());
    const google = p.yapilacaklar.filter(y => y.kaynak === 'google');
    // Görev her iki listede de aynı sahte veriden gelir: kimlikler kaynak başına ayrışır.
    expect(google.map(y => y.id).sort()).toEqual([googleGorevKimligi(kaynakId('Bir'), 't1'), googleGorevKimligi(kaynakId('İki'), 't1')].sort());
    for (const y of google) {
      expect(y.id).toMatch(/^g:[A-Za-z0-9_-]{22}$/);
      expect(y).toMatchObject({ tamamlanabilir: true, revizyon: null, baslik: 'Fatura öde' });
    }
    expect(JSON.stringify(p)).not.toContain('Bugün biten');
    expect(p.yapilacaklar.find(y => y.kaynak === 'apple')).toMatchObject({ id: expect.stringMatching(/^harici:/) as string, tamamlanabilir: false });
    for (const k of servis.liste().kaynaklar) expect(JSON.stringify(p)).not.toContain(k.id);
  });
});

describe('gorev.tamamla', () => {
  it('Google’a yazar, önbellek ve paket hemen güncellenir; tekrarında yeniden yazmaz', async () => {
    const id = googleGorevKimligi(kaynakId('İki'), 't1');
    expect(await bugun.gorevTamamla(tamamla(id))).toEqual({ durum: 'tamam' });
    expect(yazimlar('PATCH')).toHaveLength(1);
    expect(paket().yapilacaklar.some(y => y.id === id)).toBe(false);
    expect(await bugun.gorevTamamla(tamamla(id))).toEqual({ durum: 'tamam' });
    expect(yazimlar('PATCH')).toHaveLength(1);
    expect(KURTARILABILIR.has('gorev.tamamla')).toBe(true);
  });

  it('bilinmeyen kimlik, kilitli kasa, kapalı takvim ve eski jeton', async () => {
    const id = googleGorevKimligi(kaynakId('Bir'), 't1');
    expect(await bugun.gorevTamamla(tamamla('g:bilinmiyor'))).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    expect(await bugun.gorevTamamla(tamamla('harici:0'))).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    kasaAcik = false;
    expect(await bugun.gorevTamamla(tamamla(id))).toEqual({ durum: 'ret', kod: 'kasa_kilitli' });
    kasaAcik = true;
    takvim = null;
    expect(await bugun.gorevTamamla(tamamla(id))).toEqual({ durum: 'ret', kod: 'desteklenmiyor' });
    takvim = servis;
    g.sahte.yazmaYasak = true;
    expect(await bugun.gorevTamamla(tamamla(id))).toEqual({ durum: 'ret', kod: 'google_yazma_izni' });
    expect(yazimlar('PATCH')).toHaveLength(1);
  });
});

describe('gorev.ekle', () => {
  const ekle = (baslik: string, vadeGun?: string): Extract<TelYuk, { tur: 'gorev.ekle' }> =>
    ({ tur: 'gorev.ekle', islemId: kimlikUret(), baslik, ...(vadeGun === undefined ? {} : { vadeGun }) });

  it('@default listesine (gerçek kimliğe eşlenen kaynağa) ekler ve kurtarılabilir değildir', async () => {
    expect(await bugun.gorevEkle(ekle('Süt al', '2026-11-24'))).toEqual({ durum: 'tamam' });
    expect(yazimlar('POST')).toMatchObject([{ yol: '/tasks/v1/lists/gl-2/tasks' }]);
    expect(JSON.parse(yazimlar('POST')[0]?.govde ?? '')).toEqual({ title: 'Süt al', due: '2026-11-24T00:00:00.000Z' });
    expect(servis.liste().gorevler.some(t => t.kaynakId === kaynakId('İki') && t.baslik.deger === 'Süt al')).toBe(true);
    expect(KURTARILABILIR.has('gorev.ekle')).toBe(false);
  });

  it('geçersiz gün, kilitli kasa; yalnız ağ hatası belirsiz, kesin red google_hata', async () => {
    expect(await bugun.gorevEkle(ekle('x', '2026-02-30'))).toEqual({ durum: 'ret', kod: 'gecersiz_yuk' });
    kasaAcik = false;
    expect(await bugun.gorevEkle(ekle('x'))).toEqual({ durum: 'ret', kod: 'kasa_kilitli' });
    kasaAcik = true;
    takvim = { ...servis, gorevEkle: async () => { throw new GoogleHatasi('ag'); } };
    expect(await bugun.gorevEkle(ekle('x'))).toEqual({ durum: 'belirsiz', kod: 'belirsiz' });
    for (const kod of ['kota', 'yanit'] as const) {
      takvim = { ...servis, gorevEkle: async () => { throw new GoogleHatasi(kod); } };
      expect(await bugun.gorevEkle(ekle('x'))).toEqual({ durum: 'ret', kod: 'google_hata' });
    }
    expect(yazimlar('POST')).toHaveLength(0);
  });

  it('dağıtıcı iki türü yönlendirir; başarıda ve gorev_yok/yazma izni retlerinde Bugün paketi tazelenir', async () => {
    const tazele = vi.fn(async () => undefined);
    const dagit = dagiticiKur({
      depo: {} as MobilDepo, isler: {} as never, onaylar: {} as never, bugun, push: {} as never, cihaz: () => null,
      saat: () => BASLA, yuk: async () => null,
      anliklar: { kayit: tazele, bugun: tazele, proje: tazele, onay: tazele, ortam: tazele, oturum: tazele },
    });
    expect(await dagit(ekle('Dağıtılan'), BAGLAM)).toEqual({ durum: 'tamam' });
    expect(await dagit(tamamla('g:yok'), BAGLAM)).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    expect(tazele).toHaveBeenCalledTimes(2);
    expect(await dagit(ekle('x', '2026-02-30'), BAGLAM)).toEqual({ durum: 'ret', kod: 'gecersiz_yuk' });
    expect(tazele).toHaveBeenCalledTimes(2);
    g.sahte.yazmaYasak = true;
    expect(await dagit(tamamla(googleGorevKimligi(kaynakId('Bir'), 't1')), BAGLAM)).toEqual({ durum: 'ret', kod: 'google_yazma_izni' });
    expect(tazele).toHaveBeenCalledTimes(3);
  });
});

describe('yazma izni olmayan (eski tasks.readonly) bağlantı', () => {
  it('kapsam kaydedilir: paket tamamlanamaz, yazım Google’a gitmeden google_yazma_izni', async () => {
    g.sahte.kapsam = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks.readonly';
    g.oauth.unut(servis.liste().google.baglantilar[0]?.id ?? '');
    await servis.yenile();
    expect(servis.liste().google.baglantilar[0]?.yazma).toBe(false);
    const google = paket().yapilacaklar.filter(y => y.kaynak === 'google');
    expect(google.length).toBeGreaterThan(0);
    for (const y of google) expect(y.tamamlanabilir).toBe(false);
    const once = g.sahte.istekler.length;
    expect(await bugun.gorevTamamla(tamamla(googleGorevKimligi(kaynakId('Bir'), 't1')))).toEqual({ durum: 'ret', kod: 'google_yazma_izni' });
    expect(await bugun.gorevEkle({ tur: 'gorev.ekle', islemId: kimlikUret(), baslik: 'x' })).toEqual({ durum: 'ret', kod: 'google_yazma_izni' });
    expect(g.sahte.istekler.slice(once)).toEqual([]);
  });
});

describe('gorev.guncelle ve gorev.sil', () => {
  const guncelle = (gorevId: string, alanlar: Omit<Extract<TelYuk, { tur: 'gorev.guncelle' }>, 'tur' | 'islemId' | 'gorevId'>): Extract<TelYuk, { tur: 'gorev.guncelle' }> =>
    ({ tur: 'gorev.guncelle', islemId: kimlikUret(), gorevId, ...alanlar });
  const ayrintili = () => new BugunKaynagi({
    depo: {} as MobilDepo, kasa: () => ({ durum: 'acik' }) as unknown as Kasa, etkin: () => null,
    kayitModu: { acik: false, rev: 1 }, kimlik: kimlikCeviriciKur(new KayitModu()), hatirlatma: () => null, notlar: () => null,
    takvim: () => takvim, rutin: () => null, vadeler: () => [], saat: () => BASLA, gorevAyrinti: true,
  }).paket('c', { isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0 });

  it('başlık, not, tarih yalnız gönderilen alanlarla PATCH; boş not ve null tarih temizler; kurtarılabilir', async () => {
    const id = googleGorevKimligi(kaynakId('İki'), 't1');
    expect(await bugun.gorevGuncelle(guncelle(id, { baslik: 'Faturayı öde', not: 'IBAN ekte', vadeGun: '2026-11-25' }))).toEqual({ durum: 'tamam' });
    expect(JSON.parse(yazimlar('PATCH')[0]?.govde ?? '')).toEqual({ title: 'Faturayı öde', notes: 'IBAN ekte', due: '2026-11-25T00:00:00.000Z' });
    expect(await bugun.gorevGuncelle(guncelle(id, { not: '', vadeGun: null }))).toEqual({ durum: 'tamam' });
    expect(JSON.parse(yazimlar('PATCH')[1]?.govde ?? '')).toEqual({ notes: null, due: null });
    const y = ayrintili().yapilacaklar.find(x => x.id === id);
    expect(y).toMatchObject({ baslik: 'Faturayı öde', vade: null });
    expect(y?.not).toBeUndefined();
    expect(KURTARILABILIR.has('gorev.guncelle')).toBe(true);
    expect(KURTARILABILIR.has('gorev.sil')).toBe(false);
  });

  it('tamamlanan görev ayrıntılı pakette tamamlandi ile kalır; geri al needsAction yazar', async () => {
    const id = googleGorevKimligi(kaynakId('Bir'), 't1');
    await bugun.gorevTamamla(tamamla(id));
    const p = BugunPaketYukuSemasi.parse(ayrintili());
    expect(p.yapilacaklar.find(x => x.id === id)).toMatchObject({ tamamlandi: true, tamamlanabilir: true });
    expect(p.yapilacaklar.filter(x => x.kaynak === 'google' && x.tamamlandi === true).length).toBeGreaterThanOrEqual(2);
    expect(p.sayilar.yapilacak).toBe(p.yapilacaklar.filter(x => x.tamamlandi !== true).length);
    // Bayrak kapalıyken eski Cep için alanlar ve tamamlananlar gitmez.
    expect(JSON.stringify(paket())).not.toContain('tamamlandi');
    expect(await bugun.gorevGuncelle(guncelle(id, { tamamlandi: false }))).toEqual({ durum: 'tamam' });
    expect(JSON.parse(yazimlar('PATCH').at(-1)?.govde ?? '')).toEqual({ status: 'needsAction', completed: null });
    expect(ayrintili().yapilacaklar.find(x => x.id === id)?.tamamlandi).toBeUndefined();
  });

  it('not pakete girer; uzun not notUzun olur ve telefondan değiştirilemez', async () => {
    g.sahte.gorevler = [
      { id: 'n1', title: 'Kısa notlu', status: 'needsAction', notes: 'kısa not' },
      { id: 'n2', title: 'Uzun notlu', status: 'needsAction', notes: 'u'.repeat(1500) },
    ];
    await servis.yenile();
    const p = BugunPaketYukuSemasi.parse(ayrintili());
    const kisa = googleGorevKimligi(kaynakId('Bir'), 'n1');
    const uzun = googleGorevKimligi(kaynakId('Bir'), 'n2');
    expect(p.yapilacaklar.find(x => x.id === kisa)).toMatchObject({ not: 'kısa not' });
    expect(p.yapilacaklar.find(x => x.id === uzun)).toMatchObject({ notUzun: true });
    expect(p.yapilacaklar.find(x => x.id === uzun)?.not).toBeUndefined();
    expect(await bugun.gorevGuncelle(guncelle(uzun, { not: 'yeni' }))).toEqual({ durum: 'ret', kod: 'salt_okunur' });
    expect(await bugun.gorevGuncelle(guncelle(uzun, { baslik: 'Yeni ad' }))).toEqual({ durum: 'tamam' });
  });

  it('kayıt modunda gizli not notUzun gider ve telefondan ezilemez', async () => {
    g.sahte.gorevler = [{ id: 'n1', title: 'Notlu', status: 'needsAction', notes: 'IBAN-KANARYA' }];
    await servis.yenile();
    const gizli = new BugunKaynagi({
      depo: {} as MobilDepo, kasa: () => ({ durum: 'acik' }) as unknown as Kasa, etkin: () => null,
      kayitModu: { acik: true, rev: 2 }, kimlik: kimlikCeviriciKur(new KayitModu()), hatirlatma: () => null, notlar: () => null,
      takvim: () => takvim, rutin: () => null, vadeler: () => [], saat: () => BASLA, gorevAyrinti: true,
    });
    const id = googleGorevKimligi(kaynakId('Bir'), 'n1');
    const p = gizli.paket('c', { isTtlSaat: 72, pushPlaniBitis: null, onaySayisi: 0 });
    expect(JSON.stringify(p)).not.toContain('IBAN-KANARYA');
    expect(p.yapilacaklar.find(x => x.id === id)).toMatchObject({ notUzun: true });
    expect(await gizli.gorevGuncelle(guncelle(id, { not: 'x' }))).toEqual({ durum: 'ret', kod: 'salt_okunur' });
    expect(yazimlar('PATCH')).toHaveLength(0);
  });

  it('geçersiz gün, bilinmeyen kimlik ve yazma izni', async () => {
    const id = googleGorevKimligi(kaynakId('Bir'), 't1');
    expect(await bugun.gorevGuncelle(guncelle(id, { vadeGun: '2026-02-30' }))).toEqual({ durum: 'ret', kod: 'gecersiz_yuk' });
    expect(await bugun.gorevGuncelle(guncelle('g:yok', { baslik: 'x' }))).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    g.sahte.yazmaYasak = true;
    expect(await bugun.gorevGuncelle(guncelle(id, { baslik: 'x' }))).toEqual({ durum: 'ret', kod: 'google_yazma_izni' });
    expect(await bugun.gorevSil({ tur: 'gorev.sil', islemId: kimlikUret(), gorevId: id })).toEqual({ durum: 'ret', kod: 'google_yazma_izni' });
  });

  it('sil Google’dan ve paketten kaldırır; ağ hatası belirsiz', async () => {
    const id = googleGorevKimligi(kaynakId('Bir'), 't1');
    const sil = (gorevId: string): Extract<TelYuk, { tur: 'gorev.sil' }> => ({ tur: 'gorev.sil', islemId: kimlikUret(), gorevId });
    expect(await bugun.gorevSil(sil(id))).toEqual({ durum: 'tamam' });
    expect(yazimlar('DELETE')).toMatchObject([{ yol: '/tasks/v1/lists/gl-1/tasks/t1' }]);
    expect(paket().yapilacaklar.some(y => y.id === id)).toBe(false);
    expect(await bugun.gorevSil(sil(id))).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    takvim = { ...servis, gorevSil: async () => { throw new GoogleHatasi('ag'); } };
    expect(await bugun.gorevSil(sil(googleGorevKimligi(kaynakId('İki'), 't1')))).toEqual({ durum: 'belirsiz', kod: 'belirsiz' });
  });

  it('dağıtıcı guncelle ve sil yükünü yönlendirir; başarıda Bugün paketi tazelenir', async () => {
    const tazele = vi.fn(async () => undefined);
    const dagit = dagiticiKur({
      depo: {} as MobilDepo, isler: {} as never, onaylar: {} as never, bugun, push: {} as never, cihaz: () => null,
      saat: () => BASLA, yuk: async () => null,
      anliklar: { kayit: tazele, bugun: tazele, proje: tazele, onay: tazele, ortam: tazele, oturum: tazele },
    });
    const id = googleGorevKimligi(kaynakId('Bir'), 't1');
    expect(await dagit(guncelle(id, { baslik: 'Dağıtılan' }), BAGLAM)).toEqual({ durum: 'tamam' });
    expect(await dagit({ tur: 'gorev.sil', islemId: kimlikUret(), gorevId: id }, BAGLAM)).toEqual({ durum: 'tamam' });
    expect(tazele).toHaveBeenCalledTimes(2);
  });
});
