import { KatalogGuncellemeVerisiSemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { AN_2026, kabulKarari } from '../fiyat/ortak.js';
import { kod, kur, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

let teklifSirasi = 0;
/** Her emsal ayrı bir kabul edilmiş teklif (eşik üç ayrı teklifle sınanır). */
function kabulYaz(x: EkIsKurulumu, onaylanan: number): void {
  teklifSirasi += 1;
  const teklifId = `00000000-0000-4000-8000-${teklifSirasi.toString(16).padStart(12, '0')}`;
  const karar = kabulKarari({ onaylananKurus: onaylanan });
  x.db.run(`INSERT INTO fiyat_karari(ref, musteri_id, katalog_surumu, kapsam_kaynagi, girdi_json, girdi_ozeti, sonuc_json, para_birimi,
    onerilen_kurus, onaylanan_kurus, durum, teklif_id, musteri_sonucu, olusturma_at, karar_at) VALUES (?, ?, 1, 'form', ?, 'x', ?, 'TRY', ?, ?,
    'teklif_yazildi', ?, 'kabul', ?, ?)`, karar.ref, karar.musteriId, JSON.stringify(karar.girdi), JSON.stringify(karar.sonuc),
  karar.onerilenKurus, onaylanan, teklifId, AN_2026, AN_2026);
}

function kartKur(): { x: EkIsKurulumu; id: number } {
  const x = kur();
  for (const t of [900_000, 950_000, 900_000]) kabulYaz(x, t);
  expect(x.tarama.katalogTara()).toBe(true);
  const kart = x.oneri.liste({ tur: 'katalog_guncelleme' }).kartlar[0];
  if (kart === undefined) throw new Error('katalog kartı yok');
  return { x, id: kart.id };
}

const etkinSurum = (x: EkIsKurulumu): number | undefined => x.fiyat.depo.etkin()?.surum;

describe('aylık katalog güncelleme kartı', () => {
  it('kart açılır ama katalog onaysız değişmez; ayda bir kez', () => {
    const { x, id } = kartKur();
    k = x;
    const veri = KatalogGuncellemeVerisiSemasi.parse(x.oneri.kart(id).veri);
    expect(veri).toMatchObject({ surum: 2, ay: '2026-11', hucreler: [{ kalem: 'yeni_sayfa', karmasiklik: 'orta', ornekAdedi: 3 }] });
    expect(etkinSurum(x)).toBe(1);
    expect(x.fiyat.depo.oneri()).toMatchObject({ surum: 2, kaynak: 'kalibrasyon_onerisi' });
    expect(x.tarama.katalogTara()).toBe(false);
  });

  it('kart yazımı yarıda kalırsa ay izi kesinleşmez; sonraki tarama kartı açar', () => {
    const x = kur();
    k = x;
    for (const t of [900_000, 950_000, 900_000]) kabulYaz(x, t);
    const ekle = x.oneri.depo.ekle.bind(x.oneri.depo);
    x.oneri.depo.ekle = () => { throw new Error('süreç kapandı'); };
    expect(() => x.tarama.katalogTara()).toThrow('süreç kapandı');
    expect(x.fiyat.depo.taramaIzi().son_ay).not.toBe('2026-11');
    x.oneri.depo.ekle = ekle;
    expect(x.tarama.katalogTara()).toBe(true);
    expect(x.oneri.liste({ tur: 'katalog_guncelleme' }).kartlar).toHaveLength(1);
  });

  it('reddedilen kartta etkin katalog aynı kalır, öneri sürümü kapanır', () => {
    const { x, id } = kartKur();
    k = x;
    x.oneri.reddet({ oneriId: id });
    expect(etkinSurum(x)).toBe(1);
    expect(x.db.get('SELECT durum FROM fiyat_katalogu WHERE surum = 2')).toEqual({ durum: 'reddedildi' });
  });

  it('onay yerel: plan onayı, Showcase çağrısı yok, yeni sürüm etkin', async () => {
    const { x, id } = kartKur();
    k = x;
    const o = x.uygulayici.onizle({ oneriId: id });
    expect(x.db.get('SELECT kind FROM approval WHERE id = ?', o.onayId ?? '')).toEqual({ kind: 'plan' });
    expect(o.beklenenRevizyon).toBeNull();
    const { kart } = await x.uygulayici.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' });
    expect(kart.durum).toBe('uygulandi');
    expect(etkinSurum(x)).toBe(2);
    expect(x.db.get('SELECT durum FROM fiyat_katalogu WHERE surum = 1')).toEqual({ durum: 'emekli' });
    expect(x.teklifTaslak).not.toHaveBeenCalled();
  });

  it('öneri sürümü başka yoldan kapandıysa onay bayat; etkin değişmez', async () => {
    const { x, id } = kartKur();
    k = x;
    const o = x.uygulayici.onizle({ oneriId: id });
    x.fiyat.depo.reddet(2);
    expect(await kod(x.uygulayici.uygula({ oneriId: id, onayId: o.onayId ?? '', hash: o.hash ?? '' }))).toBe('onizleme_bayat');
    expect(etkinSurum(x)).toBe(1);
  });
});
