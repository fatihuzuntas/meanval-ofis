import { EkIsFiyatVerisiSemasi, OneriGuncellendiOlaySemasi } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { EkIsCikarimi } from '../../src/ekis/servis.js';
import { ANA, BASKA, IKI_SAYFA, kod, kur, MUSTERI, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

const kararSayisi = (x: EkIsKurulumu): number => x.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM fiyat_karari')?.n ?? -1;

describe('ekIs.kartAc', () => {
  it('kalibrasyon yoksa fiyat üretmez; karar ve kart yazılmaz', () => {
    k = kur({ katalog: false });
    expect(k.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', kalemler: IKI_SAYFA, acil: false }))
      .toEqual({ tur: 'kalibrasyon_gerekli' });
    expect(kararSayisi(k)).toBe(0);
    expect(k.oneri.depo.acikSayilari().ek_is_fiyati).toBe(0);
  });

  it('etkin katalogla kart açar; aynı girdi aynı kartı döndürür, olay yalnız sayı taşır', () => {
    k = kur();
    const p = { musteriId: MUSTERI, ustTeklifId: ANA, kaynak: 'form' as const, kalemler: IKI_SAYFA, acil: false };
    const r = k.servis.kartAc(p);
    if (r.tur !== 'kart') throw new Error(`kart bekleniyordu: ${r.tur}`);
    const kart = k.oneri.kart(r.oneriId);
    const veri = EkIsFiyatVerisiSemasi.parse(kart.veri);
    expect(veri).toMatchObject({ ustTeklifId: ANA, katalogSurumu: 1, paraBirimi: 'TRY', onerilenKurus: 800_000, dayanak: 'kataloglu' });
    expect(kart).toMatchObject({ musteriId: MUSTERI, durum: 'acik', tur: 'ek_is_fiyati' });
    expect(k.fiyat.depo.karar(veri.kararRef)).toMatchObject({ durum: 'oneri', oneriId: r.oneriId, ustTeklifId: ANA });
    expect(k.servis.kartAc({ ...p, kalemler: [...IKI_SAYFA] })).toEqual(r);
    expect(kararSayisi(k)).toBe(1);
    const olay = OneriGuncellendiOlaySemasi.parse(k.olaylar.at(-1));
    expect(olay.fiyatAdedi).toBe(1);
    expect(JSON.stringify(k.olaylar)).not.toMatch(/Ornek|800000/);
  });

  it('üst teklif değişince yeni karar açar, eski kart geçersiz olur', () => {
    k = kur();
    const ilk = k.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: ANA, kaynak: 'form', kalemler: IKI_SAYFA, acil: false });
    const ikinci = k.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', kalemler: IKI_SAYFA, acil: false });
    if (ilk.tur !== 'kart' || ikinci.tur !== 'kart') throw new Error('kart bekleniyordu');
    expect(ikinci.oneriId).not.toBe(ilk.oneriId);
    expect(k.oneri.kart(ilk.oneriId).durum).toBe('gecersiz');
    expect(k.db.all('SELECT durum FROM fiyat_karari ORDER BY id')).toEqual([{ durum: 'reddedildi' }, { durum: 'oneri' }]);
  });

  it('efor bandı eksik satırı istekteki sırayla bildirir; aciliyet ve müşteri denetlenir', async () => {
    k = kur();
    const x = k;
    expect(x.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', acil: false,
      kalemler: [...IKI_SAYFA, { kalem: 'diger', adet: 1, karmasiklik: 'orta' }] })).toEqual({ tur: 'efor_gerekli', satirlar: [1] });
    x.db.run("UPDATE fiyat_katalogu SET icerik_json = json_set(icerik_json, '$.aciliyetBp', NULL) WHERE durum = 'etkin'");
    expect(await kod(() => x.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', kalemler: IKI_SAYFA, acil: true })))
      .toBe('aciliyet_tanimsiz');
    expect(await kod(() => x.servis.kartAc({ musteriId: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0', ustTeklifId: null, kaynak: 'form',
      kalemler: IKI_SAYFA, acil: false }))).toBe('musteri_yok');
    expect(await kod(() => x.servis.kartAc({ musteriId: BASKA, ustTeklifId: ANA, kaynak: 'form', kalemler: IKI_SAYFA, acil: false })))
      .toBe('girdi_gecersiz');
    expect(kararSayisi(x)).toBe(0);
  });
});

describe('ekIs.kapsam', () => {
  it('sağlayıcı yoksa form yolu; çıkarım sonucu yerelde geri çevrilir', async () => {
    k = kur({ cikarim: null });
    expect(await k.servis.kapsam({ musteriId: MUSTERI, metin: 'Yeni sayfa' })).toEqual({ tur: 'form', neden: 'saglayici_yok' });
    k.db.kapat();
    const cikarim: EkIsCikarimi = {
      cikar: async ({ maskeli }) => {
        const yer = [...maskeli.esleme.keys()][0] ?? '';
        return { tur: 'kapsam', atilanAdet: 2, sorular: [`${yer} onaylar mı?`],
          kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit', kanit: `${yer} için sayfa` }] };
      },
    };
    k = kur({ cikarim });
    const r = await k.servis.kapsam({ musteriId: MUSTERI, metin: 'Ornek Musteri için sayfa' });
    expect(r).toEqual({
      tur: 'kapsam', atilanAdet: 2, sorular: ['Ornek Musteri onaylar mı?'],
      kalemler: [{ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit', kanit: 'Ornek Musteri için sayfa', belirsizlik: null, bakimKapsaminda: false }],
    });
  });
});
