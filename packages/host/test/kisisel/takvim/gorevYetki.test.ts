// Görev yazma izni (kapsam yükseltme), yazım/senkron yarışı, not sınırı ve önbellek kenar durumları.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KasaKilitli } from '../../../src/kisisel/kasa.js';
import { takvimDeposuKur, type TakvimDeposu } from '../../../src/kisisel/takvim/depo.js';
import { gorevEkle } from '../../../src/kisisel/takvim/gorevYazma.js';
import { takvimServisiKur, type TakvimServisi } from '../../../src/kisisel/takvim/servis.js';
import { googleKur, kasaErisimiKur, SahteEventKit, tarayiciDonusu, type GoogleKurulumu } from './kurulum.js';

const BASLA = Date.parse('2026-11-23T06:00:00Z'); // İstanbul 09:00
const SALT_OKUMA = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks.readonly';

let dizin: string;
let an: number;
let g: GoogleKurulumu;
let kasa: ReturnType<typeof kasaErisimiKur>;
let servis: TakvimServisi;

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'takvim-yetki-'));
  an = BASLA;
  g = await googleKur(() => an);
  g.sahte.saat = () => an;
  g.sahte.gorevler = [{ id: 't1', title: 'Fatura öde', status: 'needsAction' }];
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

async function googleBagla(baglantiId?: string): Promise<string> {
  const { url } = await servis.googleBaglan(baglantiId);
  await tarayiciDonusu(url);
  await vi.waitFor(() => expect(servis.liste().google.baglantilar).toHaveLength(1));
  await vi.waitFor(() => expect(servis.liste().google.akis).toBe('yok'));
  await servis.yenile();
  return servis.liste().google.baglantilar[0]?.id ?? '';
}

const gorevKaynagi = () => servis.liste().kaynaklar.find(k => k.tur === 'google' && k.icerik === 'gorev');
const gorev = (gorevId: string) => servis.liste().gorevler.find(t => t.gorevId === gorevId);
const yazimSayisi = () => g.sahte.istekler.filter(i => i.yontem !== 'GET' && i.yol.startsWith('/tasks/')).length;

describe('yazma izni', () => {
  it('eski salt-okuma kapsamı kaydedilir; aynı bağlantı kimliğiyle yeniden bağlanınca kaynaklar korunur', async () => {
    g.sahte.kapsam = SALT_OKUMA;
    const id = await googleBagla();
    expect(servis.liste().google.baglantilar).toEqual([{ id, durum: 'bagli', yazma: false }]);
    const once = servis.liste().kaynaklar.map(k => k.id).sort();
    expect(gorevKaynagi()?.yazilabilir).toBe(false);
    await expect(servis.gorevGuncelle({ kaynakId: gorevKaynagi()?.id ?? '', gorevId: 't1', tamamlandi: true }))
      .rejects.toMatchObject({ kod: 'yazma_izni' });
    expect(yazimSayisi()).toBe(0);

    g.sahte.kapsam = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks';
    const { url } = await servis.googleBaglan(id);
    await tarayiciDonusu(url);
    await vi.waitFor(() => expect(servis.liste().google.baglantilar).toEqual([{ id, durum: 'bagli', yazma: true }]));
    await servis.yenile();
    expect(servis.liste().kaynaklar.map(k => k.id).sort()).toEqual(once);
    expect(gorevKaynagi()?.yazilabilir).toBe(true);
    await servis.gorevGuncelle({ kaynakId: gorevKaynagi()?.id ?? '', gorevId: 't1', tamamlandi: true });
    expect(gorev('t1')?.tamamlandi).toBe(true);
  });

  it('kapsamı bilinmeyen (eski kayıt) bağlantı ilk 403’te kalıcı olarak yazmasız işaretlenir', async () => {
    await googleBagla();
    kasa.db.run('DELETE FROM google_baglanti_yetki');
    expect(servis.liste().google.baglantilar[0]?.yazma).toBe(true);
    g.sahte.yazmaYasak = true;
    const kaynakId = gorevKaynagi()?.id ?? '';
    await expect(servis.gorevSil({ kaynakId, gorevId: 't1' })).rejects.toMatchObject({ kod: 'yazma_izni' });
    expect(servis.liste().google.baglantilar[0]?.yazma).toBe(false);
    expect(yazimSayisi()).toBe(1);
    await expect(servis.gorevSil({ kaynakId, gorevId: 't1' })).rejects.toMatchObject({ kod: 'yazma_izni' });
    expect(yazimSayisi()).toBe(1);
  });
});

describe('yazım/senkron yarışı', () => {
  /** Senkronun ilk görev GET'i yanıtı hesaplanmış (eski anlık görüntü) hâlde bekletilir; arada yazım yapılır. */
  async function yarisla(yazim: () => Promise<unknown>): Promise<void> {
    let serbest: (() => void) | undefined;
    g.sahte.bekle = async (yontem, yol) => {
      if (yontem !== 'GET' || !yol.endsWith('/tasks') || serbest !== undefined) return;
      await new Promise<void>(c => { serbest = c; });
    };
    an += 60_000;
    const senkron = servis.yenile();
    await vi.waitFor(() => expect(serbest).toBeDefined());
    await yazim();
    serbest?.();
    await senkron;
    g.sahte.bekle = undefined;
  }

  beforeEach(async () => { await googleBagla(); });

  it('ekle: uçuştaki senkron yeni görevi düşürmez', async () => {
    let yeni = '';
    await yarisla(async () => { yeni = (await servis.gorevEkle({ kaynakId: gorevKaynagi()?.id ?? '', baslik: 'Yeni' })).gorevId; });
    expect(gorev(yeni)?.baslik.deger).toBe('Yeni');
    await servis.yenile();
    expect(gorev(yeni)).toBeDefined();
  });

  it('sil: uçuştaki senkron silineni geri getirmez', async () => {
    await yarisla(() => servis.gorevSil({ kaynakId: gorevKaynagi()?.id ?? '', gorevId: 't1' }));
    expect(gorev('t1')).toBeUndefined();
  });

  it('tamamla: uçuştaki senkron açık hâle döndürmez', async () => {
    await yarisla(() => servis.gorevGuncelle({ kaynakId: gorevKaynagi()?.id ?? '', gorevId: 't1', tamamlandi: true }));
    expect(gorev('t1')?.tamamlandi).toBe(true);
  });
});

describe('liste ve önbellek kenarları', () => {
  beforeEach(async () => { await googleBagla(); });

  it('2000’den uzun Google notu kırpılır ve notKirpildi işaretlenir', async () => {
    g.sahte.gorevler = [{ id: 'uzun', title: 'U', status: 'needsAction', notes: 'n'.repeat(2500) }, { id: 'kisa', title: 'K', notes: 'n' }];
    await servis.yenile();
    expect(gorev('uzun')).toMatchObject({ notKirpildi: true });
    expect(gorev('uzun')?.not?.deger).toHaveLength(2000);
    expect(gorev('kisa')).not.toHaveProperty('notKirpildi');
  });

  it('dün tamamlanan, senkron olmadan ertesi gün listeden düşer', async () => {
    await servis.gorevGuncelle({ kaynakId: gorevKaynagi()?.id ?? '', gorevId: 't1', tamamlandi: true });
    expect(gorev('t1')?.tamamlandi).toBe(true);
    an += 24 * 3_600_000;
    expect(gorev('t1')).toBeUndefined();
  });

  it('Google yazımı başarılıysa önbellek hatası yutulur; kaynak kaldırıldıysa kaynak_yok', async () => {
    const d = takvimDeposuKur(() => kasa);
    const kaynakId = gorevKaynagi()?.id ?? '';
    const bozuk: TakvimDeposu = { ...d, gorevKaydet: () => { throw new KasaKilitli(); } };
    const b = { depo: bozuk, api: g.api, simdi: an, dokundu: () => undefined };
    await expect(gorevEkle(b, { kaynakId, baslik: 'Kilitte' })).resolves.toMatchObject({ kaynakId });
    expect(g.sahte.gorevler.some(x => x['title'] === 'Kilitte')).toBe(true);

    let serbest: (() => void) | undefined;
    g.sahte.bekle = async (yontem) => { if (yontem === 'POST') await new Promise<void>(c => { serbest = c; }); };
    const yazim = servis.gorevEkle({ kaynakId, baslik: 'Kaldırılırken' });
    await vi.waitFor(() => expect(serbest).toBeDefined());
    servis.googleKaldir(servis.liste().google.baglantilar[0]?.id ?? '');
    serbest?.();
    await expect(yazim).rejects.toMatchObject({ kod: 'kaynak_yok' });
  });
});
