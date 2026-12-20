import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NotKaydetParams, TakvimListeSonucu } from '@ofis/contracts';
import { notlarServisiKur, type NotlarServisi } from '../../../src/kisisel/notlar/servis.js';
import { NotHatasi } from '../../../src/kisisel/notlar/tipler.js';
import { kasaKur, sahteGorevOlusturucu } from './kurulum.js';

const KANARYA = 'NOT-KANARYA-9c41';
const SAGLIK_KANARYA = 'SAGLIK-NOT-KANARYA-77ab';
const GUN = '2026-11-22';
// 2026-11-22 12:00 İstanbul
const SIMDI = Date.UTC(2026, 10, 22, 9, 0);
let dizin: string;
let kasa: ReturnType<typeof kasaKur>;
let gorev: ReturnType<typeof sahteGorevOlusturucu>;
let ayar: { etkin: boolean; telegram?: 'sayi' | 'baslik' };
let harici: TakvimListeSonucu['gorevler'];
let simdi: number;
let servis: NotlarServisi;

const yeni = (ek: Partial<NotKaydetParams> = {}): NotKaydetParams => ({ tur: 'yapilacak', sinif: 'ozel', baslik: KANARYA, ...ek });
const ata = (id: string) => ({ id, calisanId: 'claude-1', projeId: 'proje-a' });

function kur(): NotlarServisi {
  return notlarServisiKur({
    kasa: () => kasa, ayar: () => ayar, harici: () => harici, gorevOlustur: () => gorev.olustur, simdi: () => simdi,
  });
}

beforeEach(() => {
  dizin = mkdtempSync(join(tmpdir(), 'not-'));
  kasa = kasaKur(join(dizin, 'k.db'));
  gorev = sahteGorevOlusturucu();
  ayar = { etkin: true };
  harici = [];
  simdi = SIMDI;
  servis = kur();
});

afterEach(() => {
  kasa.db.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

describe('CRUD ve sınıf', () => {
  it('kaydeder, listeler, revizyon çakışmasını reddeder; başlık sınıflı döner', () => {
    const { id } = servis.kaydet(yeni({ govde: 'ayrıntı', vade: GUN }));
    const [oge] = servis.liste().ogeler;
    expect(oge).toMatchObject({ id, tur: 'yapilacak', sinif: 'ozel', revizyon: 1, vade: GUN, atandi: false, atanabilir: true });
    expect(oge?.baslik).toEqual({ sinif: 'ozel', deger: KANARYA });
    const g = servis.kaydet(yeni({ id, revizyon: 1, baslik: 'Yeni' }));
    expect(g.revizyon).toBe(2);
    expect(() => servis.kaydet(yeni({ id, revizyon: 1, baslik: 'Eski' }))).toThrow(expect.objectContaining({ kod: 'revizyon_degisti' }));
    expect(servis.tamamla(id, 2, true).revizyon).toBe(3);
    expect(servis.liste('acik').ogeler).toHaveLength(0);
    expect(servis.liste('tamam').ogeler).toHaveLength(1);
    expect(servis.sil(id)).toBe(true);
  });

  it('revizyonlu silme: gösterilen sürüm değiştiyse silmez', () => {
    const { id } = servis.kaydet(yeni());
    servis.kaydet(yeni({ id, revizyon: 1, baslik: 'Başka istemci' }));
    expect(() => servis.sil(id, 1)).toThrow(expect.objectContaining({ kod: 'revizyon_degisti' }));
    expect(servis.liste().ogeler).toHaveLength(1);
    expect(servis.sil(id, 2)).toBe(true);
    expect(servis.sil(id, 2)).toBe(false);
  });

  it('kasada başlık düz metin olarak durmaz', () => {
    servis.kaydet(yeni({ govde: 'gizli-govde-5521' }));
    kasa.db.kapat();
    const ham = readFileSync(join(dizin, 'k.db')).toString('latin1');
    expect(ham).not.toContain(KANARYA);
    expect(ham).not.toContain('gizli-govde-5521');
    kasa = kasaKur(join(dizin, 'k.db'));
    servis = kur();
  });

  it('kopya ve tür dönüştürme sınıfı taşır; sınıf düşürme yalnız açık onayla', () => {
    const { id } = servis.kaydet(yeni({ sinif: 'saglik', baslik: SAGLIK_KANARYA }));
    const kopya = servis.kopyala(id);
    expect(kopya.sinif).toBe('saglik');
    const donusum = servis.kaydet(yeni({ id, revizyon: 1, sinif: 'saglik', tur: 'not', baslik: SAGLIK_KANARYA }));
    expect(donusum.sinif).toBe('saglik');
    expect(() => servis.kaydet(yeni({ id, revizyon: 2, sinif: 'ozel', baslik: SAGLIK_KANARYA })))
      .toThrow(expect.objectContaining({ kod: 'sinif_dusurme_onayi' }));
    expect(servis.kaydet(yeni({ id, revizyon: 2, sinif: 'ozel', baslik: SAGLIK_KANARYA, sinifiDusur: true })).sinif).toBe('ozel');
  });

  it('modül kapalıyken ya da kasa kilitliyken kullanılamaz', () => {
    ayar = { etkin: false };
    expect(() => servis.liste()).toThrow(expect.objectContaining({ name: 'NotlarKapali' }));
    ayar = { etkin: true };
    const kilitli = notlarServisiKur({ kasa: () => null, ayar: () => ayar });
    expect(kilitli.etkinMi()).toBe(false);
    // Kilitli kasa ayrı neden: panel "modülü aç" değil kasa çözümünü gösterir.
    expect(() => kilitli.liste()).toThrow(expect.objectContaining({ name: 'KasaKilitli' }));
  });
});

describe('Yarına ertele', () => {
  const ham = (id: string) => kasa.db.get<{ veri_enc: Uint8Array; due_date: string | null; revision: number; status: string }>(
    'SELECT veri_enc, due_date, revision, status FROM personal_item WHERE id = ?', id)!;

  it('yalnız vade ve revizyon değişir; şifreli bayt ve saat aynı kalır', () => {
    const { id } = servis.kaydet(yeni({ vade: GUN, vadeSaati: '10:30', govde: 'g' }));
    const once = ham(id);
    expect(servis.ertele(id, 1, '2026-11-23')).toEqual({ id, revizyon: 2, sinif: 'ozel' });
    const sonra = ham(id);
    expect(Buffer.from(sonra.veri_enc).equals(Buffer.from(once.veri_enc))).toBe(true);
    expect(sonra).toMatchObject({ due_date: '2026-11-23', revision: 2, status: 'acik' });
    expect(servis.liste().ogeler[0]).toMatchObject({ vade: '2026-11-23', vadeSaati: '10:30', revizyon: 2 });
    expect(servis.liste().ogeler[0]?.baslik.deger).toBe(KANARYA);
  });

  it('eski revizyon, bilinmeyen öğe ve süren atama reddedilir; çift çağrı tek başarı', () => {
    const { id } = servis.kaydet(yeni({ vade: GUN }));
    servis.ertele(id, 1, '2026-11-23');
    expect(() => servis.ertele(id, 1, '2026-11-24')).toThrow(expect.objectContaining({ kod: 'revizyon_degisti' }));
    expect(ham(id)).toMatchObject({ due_date: '2026-11-23', revision: 2 });
    expect(() => servis.ertele(crypto.randomUUID(), 1, GUN)).toThrow(expect.objectContaining({ kod: 'bulunamadi' }));
    kasa.db.run("UPDATE personal_item SET task_id = 'ata:x' WHERE id = ?", id);
    expect(() => servis.ertele(id, 2, '2026-11-24')).toThrow(expect.objectContaining({ kod: 'ata_suruyor' }));
    expect(ham(id).revision).toBe(2);
  });

  it('modül kapalıyken ya da kasa kilitliyken kullanılamaz', () => {
    const { id } = servis.kaydet(yeni({ vade: GUN }));
    ayar = { etkin: false };
    expect(() => servis.ertele(id, 1, GUN)).toThrow(expect.objectContaining({ name: 'NotlarKapali' }));
    ayar = { etkin: true };
    const kilitli = notlarServisiKur({ kasa: () => null, ayar: () => ayar });
    expect(() => kilitli.ertele(id, 1, GUN)).toThrow(expect.objectContaining({ name: 'KasaKilitli' }));
  });
});

describe('Çalışana ata (§27.5 kabul)', () => {
  it('atanmamış not hiçbir göreve gitmez: düzenleme, vade geçirme, liste, özet AI çağırmaz', () => {
    const { id } = servis.kaydet(yeni({ vade: GUN, vadeSaati: '10:00' }));
    servis.kaydet(yeni({ id, revizyon: 1, vade: '2026-11-20', vadeSaati: '10:00', baslik: `${KANARYA}-2` }));
    simdi += 3 * 86_400_000;
    servis.liste('hepsi');
    servis.ozetBlogu(GUN, false);
    servis.yaklasanlar(simdi, 86_400_000);
    expect(gorev.girdiler).toHaveLength(0);
  });

  it('saglik işaretli öğe: önizleme ve atama reddedilir, 0 görev, DB bağı yok', async () => {
    const { id } = servis.kaydet(yeni({ sinif: 'saglik', baslik: SAGLIK_KANARYA }));
    expect(() => servis.ataOnizle(ata(id))).toThrow(expect.objectContaining({ kod: 'saglik_atanamaz' }));
    await expect(servis.ata({ ...ata(id), onizlemeHash: 'a'.repeat(43) })).rejects.toMatchObject({ kod: 'saglik_atanamaz' });
    expect(gorev.girdiler).toHaveLength(0);
    expect(kasa.db.get("SELECT 1 AS x FROM personal_item WHERE task_id IS NOT NULL")).toBeUndefined();
    expect(servis.liste().ogeler[0]).toMatchObject({ atanabilir: false });
    // DB düzeyinde de kapalı: saglik satırına görev bağı yazılamaz.
    expect(() => kasa.db.run("UPDATE personal_item SET task_id = 'x' WHERE id = ?", id)).toThrow();
  });

  it('önizleme birebir metni gösterir; iptal (önizleyip vazgeçmek) 0 görev üretir', () => {
    const { id } = servis.kaydet(yeni({ govde: 'ayrıntı satırı' }));
    const o = servis.ataOnizle(ata(id));
    expect(o.metin).toEqual({ sinif: 'ozel', deger: `${KANARYA}\n\nayrıntı satırı` });
    expect(o).toMatchObject({ calisanId: 'claude-1', projeId: 'proje-a' });
    expect(o.uyari).toContain('görev verisidir');
    expect(gorev.girdiler).toHaveLength(0);
  });

  it('onay yalnız o öğenin metnini sensitivity=ozel ile iletir; diğer öğeler gitmez', async () => {
    servis.kaydet(yeni({ baslik: 'BASKA-OGE-KANARYA' }));
    const { id } = servis.kaydet(yeni());
    const o = servis.ataOnizle(ata(id));
    const s = await servis.ata({ ...ata(id), onizlemeHash: o.onizlemeHash });
    expect(s).toEqual({ id, gorevId: 'gorev-1', tekrar: false });
    expect(gorev.girdiler).toEqual([{ calisanId: 'claude-1', projeId: 'proje-a', prompt: KANARYA, sensitivity: 'ozel' }]);
    expect(JSON.stringify(gorev.girdiler)).not.toContain('BASKA-OGE-KANARYA');
    expect(servis.liste().ogeler.find(x => x.id === id)).toMatchObject({ atandi: true, atanabilir: false });
  });

  it('aynı onayı iki kez iletmek (ardışık ve eşzamanlı) tek görev üretir', async () => {
    gorev = sahteGorevOlusturucu({ gecikmeMs: 20 });
    servis = kur();
    const { id } = servis.kaydet(yeni());
    const { onizlemeHash } = servis.ataOnizle(ata(id));
    const [a, b] = await Promise.all([servis.ata({ ...ata(id), onizlemeHash }), servis.ata({ ...ata(id), onizlemeHash })]);
    expect(a.gorevId).toBe(b.gorevId);
    expect([a.tekrar, b.tekrar].sort()).toEqual([false, true]);
    const c = await servis.ata({ ...ata(id), onizlemeHash });
    expect(c).toMatchObject({ gorevId: a.gorevId, tekrar: true });
    expect(gorev.girdiler).toHaveLength(1);
  });

  it('öğe ya da hedef değişince hash geçersiz olur; hata sonrası talep geri alınır', async () => {
    const { id } = servis.kaydet(yeni());
    const { onizlemeHash } = servis.ataOnizle(ata(id));
    servis.kaydet(yeni({ id, revizyon: 1, baslik: 'değişti' }));
    await expect(servis.ata({ ...ata(id), onizlemeHash })).rejects.toMatchObject({ kod: 'onizleme_degisti' });
    await expect(servis.ata({ ...ata(id), projeId: 'baska', onizlemeHash })).rejects.toBeInstanceOf(NotHatasi);
    expect(gorev.girdiler).toHaveLength(0);

    gorev = sahteGorevOlusturucu({ hata: true });
    servis = kur();
    const o = servis.ataOnizle(ata(id));
    await expect(servis.ata({ ...ata(id), onizlemeHash: o.onizlemeHash })).rejects.toMatchObject({ kod: 'ata_basarisiz' });
    expect(servis.liste().ogeler[0]).toMatchObject({ atandi: false, atanabilir: true });
  });

  it('görev bağlantısı yoksa açık hata; harici görev atanamaz', async () => {
    const bagsiz = notlarServisiKur({ kasa: () => kasa, ayar: () => ayar });
    const { id } = bagsiz.kaydet(yeni());
    const o = bagsiz.ataOnizle(ata(id));
    await expect(bagsiz.ata({ ...ata(id), onizlemeHash: o.onizlemeHash })).rejects.toMatchObject({ kod: 'gorev_baglantisi_yok' });
    expect(bagsiz.liste().ogeler[0]?.atandi).toBe(false);
  });
});

describe('Özet, bildirim ve harici görevler', () => {
  it('özet varsayılan sayıdır; başlık yalnız açık ayar + ozel; saglik ve kayıt modunda asla', () => {
    servis.kaydet(yeni({ vade: GUN }));
    servis.kaydet(yeni({ vade: GUN, sinif: 'saglik', baslik: SAGLIK_KANARYA }));
    servis.kaydet(yeni({ vade: '2026-12-30', baslik: 'ILERI-KANARYA' }));
    const varsayilan = servis.ozetBlogu(GUN, false) ?? '';
    expect(varsayilan).toBe('Yapılacaklar\n• 2 yapılacak');
    ayar = { etkin: true, telegram: 'baslik' };
    const baslikli = servis.ozetBlogu(GUN, false) ?? '';
    expect(baslikli).toContain(KANARYA);
    expect(baslikli).not.toContain(SAGLIK_KANARYA);
    expect(baslikli).not.toContain('ILERI-KANARYA');
    expect(baslikli).toContain('+1 yapılacak');
    expect(servis.ozetBlogu(GUN, true)).toBe('Yapılacaklar\n• 2 yapılacak');
    expect(servis.ozetBlogu('2026-01-01', false)).toBeNull();
  });

  it('vade saatli öğe Mac bildirimi üretir: ozel başlık, saglik nötr; pencere dışı yok', () => {
    servis.kaydet(yeni({ vade: GUN, vadeSaati: '13:00' }));
    servis.kaydet(yeni({ vade: GUN, vadeSaati: '12:30', sinif: 'saglik', baslik: SAGLIK_KANARYA }));
    servis.kaydet(yeni({ vade: GUN, vadeSaati: '23:00', baslik: 'UZAK' }));
    const b = servis.yaklasanlar(SIMDI, 2 * 3_600_000);
    expect(b.map(x => x.metin)).toEqual(['Hatırlatma', KANARYA]);
    expect(JSON.stringify(b)).not.toContain(SAGLIK_KANARYA);
  });

  it('Google Tasks önbelleği salt-okuma olarak birleşir; kapalı takvimde boş döner', () => {
    harici = [{
      kaynakId: crypto.randomUUID(), gorevId: 'g1', vadeGun: GUN, vadeAni: Date.UTC(2026, 10, 22, 11, 30), rozet: 'google',
      tamamlandi: false, baslik: { sinif: 'ozel', deger: 'Google görevi' }, not: null,
    }];
    const l = servis.liste().ogeler;
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ kaynak: 'harici', revizyon: null, vade: GUN, vadeSaati: '14:30', atanabilir: false });
    expect(servis.liste('tamam').ogeler).toHaveLength(0);
    const patlayan = notlarServisiKur({ kasa: () => kasa, ayar: () => ayar, harici: () => { throw new Error('x'); } });
    expect(patlayan.liste().ogeler).toHaveLength(0);
  });
});

describe('Değişiklik bildirimi (mobil push planı)', () => {
  it('her kalıcı yazımda bir kez; reddedilen yazımda ve olmayan kaydı silmede hiç', () => {
    let sayi = 0;
    const s = notlarServisiKur({ kasa: () => kasa, ayar: () => ayar, simdi: () => simdi, degisti: () => { sayi++; } });
    const { id } = s.kaydet(yeni({ vade: GUN, vadeSaati: '10:30' }));
    expect(sayi).toBe(1);
    s.kaydet(yeni({ id, revizyon: 1, vade: GUN, vadeSaati: '11:00' }));
    expect(sayi).toBe(2);
    s.ertele(id, 2, '2026-11-23');
    expect(sayi).toBe(3);
    s.tamamla(id, 3, true);
    expect(sayi).toBe(4);
    const kopya = s.kopyala(id);
    expect(sayi).toBe(5);
    expect(s.sil(kopya.id)).toBe(true);
    expect(sayi).toBe(6);
    expect(() => s.ertele(id, 1, '2026-11-24')).toThrow(expect.objectContaining({ kod: 'revizyon_degisti' }));
    expect(() => s.tamamla(id, 1, false)).toThrow(expect.objectContaining({ kod: 'revizyon_degisti' }));
    expect(() => s.kaydet(yeni({ id, revizyon: 1 }))).toThrow(expect.objectContaining({ kod: 'revizyon_degisti' }));
    expect(s.sil(crypto.randomUUID())).toBe(false);
    expect(sayi).toBe(6);
    expect(s.sil(id)).toBe(true);
    expect(sayi).toBe(7);
  });

  it('bildirim hatası yerel yazımı bozmaz', () => {
    const s = notlarServisiKur({ kasa: () => kasa, ayar: () => ayar, degisti: () => { throw new Error('köprü kapalı'); } });
    const { id } = s.kaydet(yeni({ vade: GUN }));
    expect(s.ertele(id, 1, '2026-11-23').revizyon).toBe(2);
    expect(s.liste().ogeler[0]).toMatchObject({ id, vade: '2026-11-23' });
  });
});
