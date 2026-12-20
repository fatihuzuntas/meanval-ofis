// Google Tasks yazımı (servis + senkron): sahte Google sunucusu (yalnız 127.0.0.1), gerçek kasa erişimi.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleHatasi } from '../../../src/google/oauth.js';
import { TakvimHatasi, takvimDeposuKur } from '../../../src/kisisel/takvim/depo.js';
import { takvimServisiKur, type TakvimServisi } from '../../../src/kisisel/takvim/servis.js';
import { googleKur, kasaErisimiKur, SahteEventKit, tarayiciDonusu, type GoogleKurulumu } from './kurulum.js';

const BASLA = Date.parse('2026-11-23T06:00:00Z'); // İstanbul 09:00
const BUGUN_BASI = Date.parse('2026-11-22T21:00:00Z');

let dizin: string;
let an: number;
let g: GoogleKurulumu;
let kasa: ReturnType<typeof kasaErisimiKur>;
let servis: TakvimServisi;

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'takvim-yaz-'));
  an = BASLA;
  g = await googleKur(() => an);
  g.sahte.saat = () => an;
  kasa = kasaErisimiKur(join(dizin, 'kisisel.db'));
  servis = takvimServisiKur({
    kasa: () => kasa, ayar: () => ({ etkin: true }), eventKit: new SahteEventKit().calistir, macAcikMi: () => true,
    google: { oauth: g.oauth, api: g.api, sirlar: g.sirlar }, simdi: () => an,
  });
});

afterEach(async () => {
  await servis.kapat();
  kasa.db.kapat();
  await g.sahte.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

async function googleBagla(): Promise<void> {
  const { url } = await servis.googleBaglan();
  await tarayiciDonusu(url);
  await vi.waitFor(() => expect(servis.liste().google.baglantilar).toHaveLength(1));
  await servis.yenile();
}

const gorevKaynagi = () => servis.liste().kaynaklar.find(k => k.tur === 'google' && k.icerik === 'gorev')?.id ?? '';
const gorev = (gorevId: string) => servis.liste().gorevler.find(t => t.gorevId === gorevId);
const yazimlar = () => g.sahte.istekler.filter(i => i.yontem !== 'GET' && i.yol.startsWith('/tasks/'));

describe('senkron', () => {
  it('açıkları ve bugün tamamlananları (not ile) okur; dün tamamlanan ve silinen düşer', async () => {
    g.sahte.gorevler = [
      { id: 'acik', title: 'Açık', status: 'needsAction', notes: 'NOT-KANARYA' },
      { id: 'bugun', title: 'Bugün biten', status: 'completed', completed: new Date(BUGUN_BASI + 3_600_000).toISOString() },
      { id: 'dun', title: 'Dün biten', status: 'completed', completed: new Date(BUGUN_BASI - 3_600_000).toISOString() },
      { id: 'silik', title: 'Silinen', status: 'needsAction', deleted: true },
    ];
    await googleBagla();
    expect(gorev('acik')).toMatchObject({ tamamlandi: false, not: { sinif: 'ozel', deger: 'NOT-KANARYA' } });
    expect(gorev('bugun')).toMatchObject({ tamamlandi: true, not: null });
    expect(gorev('dun')).toBeUndefined();
    expect(gorev('silik')).toBeUndefined();
    const tamamlananIstegi = g.sahte.istekler.find(i => i.yol.includes('showCompleted=true'));
    const sorgu = new URL(tamamlananIstegi?.yol ?? '/', 'http://x').searchParams;
    expect(sorgu.get('showHidden')).toBe('true');
    expect(Date.parse(sorgu.get('completedMin') ?? '')).toBe(BUGUN_BASI);
  });

  it('eski satır (yalnız başlık) okunur', () => {
    const d = takvimDeposuKur(() => kasa);
    const k = d.kaynakBulVeyaEkle({
      tur: 'eventkit', icerik: 'gorev', baglantiId: null, varsayilanGorunum: 'saat', veri: { harici: 'l', ad: 'L', hesap: '' },
    });
    const anahtar = JSON.stringify([k.id, 'eski']);
    kasa.db.run('INSERT INTO calendar_task(source_id, ext_id, due_date, due_at, veri_enc) VALUES(?, ?, NULL, NULL, ?)',
      k.id, 'eski', kasa.sifrele('calendar_task', anahtar, { baslik: 'Eski' }));
    expect(d.gorevler()).toEqual([{ kaynakId: k.id, extId: 'eski', vadeGun: null, vadeAni: null, baslik: 'Eski' }]);
  });
});

describe('yazım ve önbellek', () => {
  beforeEach(async () => {
    g.sahte.gorevler = [{ id: 't1', title: 'Fatura öde', status: 'needsAction' }];
    await googleBagla();
  });

  it('ekle: POST gövdesi ve önbellek yenilemesiz güncellenir', async () => {
    const kaynakId = gorevKaynagi();
    const s = await servis.gorevEkle({ kaynakId, baslik: 'Süt al', not: 'iki litre', vadeGun: '2026-11-25' });
    expect(s.kaynakId).toBe(kaynakId);
    expect(s.gorevId).toMatch(/^yeni-/);
    const istek = yazimlar().at(-1);
    expect(istek).toMatchObject({ yontem: 'POST', yol: '/tasks/v1/lists/gl-1/tasks' });
    expect(JSON.parse(istek?.govde ?? '')).toEqual({ title: 'Süt al', notes: 'iki litre', due: '2026-11-25T00:00:00.000Z' });
    expect(gorev(s.gorevId)).toMatchObject({ vadeGun: '2026-11-25', tamamlandi: false, baslik: { deger: 'Süt al' }, not: { deger: 'iki litre' } });
  });

  it('güncelle: tamamla, geri al (completed null), vade ve not temizleme', async () => {
    const kaynakId = gorevKaynagi();
    await servis.gorevGuncelle({ kaynakId, gorevId: 't1', tamamlandi: true });
    expect(JSON.parse(yazimlar().at(-1)?.govde ?? '')).toEqual({ status: 'completed' });
    expect(yazimlar().at(-1)).toMatchObject({ yontem: 'PATCH', yol: '/tasks/v1/lists/gl-1/tasks/t1' });
    expect(gorev('t1')?.tamamlandi).toBe(true);
    // Tamamlanan bugün listede kalır; senkron sonrasında da.
    await servis.yenile();
    expect(gorev('t1')?.tamamlandi).toBe(true);

    await servis.gorevGuncelle({ kaynakId, gorevId: 't1', tamamlandi: false, vadeGun: null, not: null, baslik: 'Yeni ad' });
    expect(JSON.parse(yazimlar().at(-1)?.govde ?? '')).toEqual({
      title: 'Yeni ad', notes: null, due: null, status: 'needsAction', completed: null,
    });
    expect(gorev('t1')).toMatchObject({ tamamlandi: false, vadeGun: null, not: null, baslik: { deger: 'Yeni ad' } });
  });

  it('sil: 204 silindi, 404 zaten yok; önbellekten düşer', async () => {
    const kaynakId = gorevKaynagi();
    expect(await servis.gorevSil({ kaynakId, gorevId: 't1' })).toEqual({ kaynakId, gorevId: 't1', silindi: true });
    expect(gorev('t1')).toBeUndefined();
    expect(await servis.gorevSil({ kaynakId, gorevId: 't1' })).toEqual({ kaynakId, gorevId: 't1', silindi: false });
  });

  it('Google’da olmayan görevi güncellemek gorev_yok ve önbellekten düşürür', async () => {
    const kaynakId = gorevKaynagi();
    g.sahte.gorevler = [];
    await expect(servis.gorevGuncelle({ kaynakId, gorevId: 't1', tamamlandi: true }))
      .rejects.toMatchObject({ name: 'GoogleHatasi', kod: 'gorev_yok' });
    expect(gorev('t1')).toBeUndefined();
  });

  it('eski salt-okuma jetonu: 403 yazma_izni; önbellek değişmez', async () => {
    g.sahte.yazmaYasak = true;
    const hata = await servis.gorevGuncelle({ kaynakId: gorevKaynagi(), gorevId: 't1', tamamlandi: true }).catch((h: unknown) => h);
    expect(hata).toBeInstanceOf(GoogleHatasi);
    expect(hata).toMatchObject({ kod: 'yazma_izni', message: 'Görev yazmak için Google bağlantısını yenileyin' });
    expect(gorev('t1')?.tamamlandi).toBe(false);
  });

  it('salt okunur kaynaklar ve bilinmeyen kaynak reddedilir', async () => {
    const takvimKaynagi = servis.liste().kaynaklar.find(k => k.tur === 'google' && k.icerik === 'takvim')?.id ?? '';
    const mac = servis.liste().kaynaklar.find(k => k.tur === 'eventkit' && k.icerik === 'gorev')?.id ?? '';
    for (const kaynakId of [takvimKaynagi, mac]) {
      await expect(servis.gorevEkle({ kaynakId, baslik: 'x' })).rejects.toMatchObject({ kod: 'salt_okunur' });
    }
    await expect(servis.gorevSil({ kaynakId: crypto.randomUUID(), gorevId: 't1' })).rejects.toBeInstanceOf(TakvimHatasi);
    await expect(servis.gorevEkle({ kaynakId: gorevKaynagi(), baslik: 'x', vadeGun: '2026-02-31' }))
      .rejects.toMatchObject({ kod: 'gecersiz_istek' });
    expect(yazimlar()).toHaveLength(0);
  });

  it('varsayılan kaynak Google’ın @default listesine eşlenir, eşleşmezse ilk görev kaynağı', async () => {
    g.sahte.gorevListeleri = [{ id: 'gl-1', title: 'Bir' }, { id: 'gl-2', title: 'İki' }];
    an += 2 * 86_400_000;
    await servis.yenile();
    const kaynak = (ad: string) => servis.liste().kaynaklar.find(k => k.tur === 'google' && k.icerik === 'gorev' && k.ad.deger.endsWith(ad))?.id;
    g.sahte.varsayilanListe = 'gl-2';
    expect(await servis.varsayilanGorevKaynagi()).toBe(kaynak('İki'));
    g.sahte.varsayilanListe = 'bilinmiyor';
    expect(await servis.varsayilanGorevKaynagi()).toBe(kaynak('Bir'));
  });
});
