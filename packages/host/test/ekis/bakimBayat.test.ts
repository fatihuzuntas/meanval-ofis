// Bakım durumu bilinmiyorken kart açılmaz; kart açıldıktan sonra rozet `tamam` olursa P1 önizlemesi düşer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testKatalogu } from '../fiyat/ortak.js';
import { ANA, IKI_SAYFA, kod, kur, MUSTERI, type EkIsKurulumu } from './ortak.js';

const durum = vi.hoisted(() => ({ tamam: null as boolean | null }));
vi.mock('../../src/ekis/bakimDurumu.js', () => ({ bakimTamamMi: () => durum.tamam }));

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; durum.tamam = null; });

function bakimliKur(): EkIsKurulumu {
  const x = kur({ katalog: false });
  const katalog = testKatalogu((g) => { g.bakimKapsami = [{ kalem: 'yeni_sayfa', azamiKarmasiklik: 'orta', azamiAdet: 5 }]; });
  x.fiyat.depo.oneriYaz({ katalog, kaynak: 'kalibrasyon', dayanak: null, approvalId: null, simdi: 0 });
  x.fiyat.depo.onayla(1, 0);
  return x;
}

describe('bakım durumu ve ek iş fiyatı', () => {
  it('bilinmeyen bakım durumunda kart açılmaz; sonradan tamam olan rozet önizlemeyi bayat yapar', async () => {
    k = bakimliKur();
    const x = k;
    const p = { musteriId: MUSTERI, ustTeklifId: ANA, kaynak: 'form' as const, kalemler: IKI_SAYFA, acil: false };
    expect(await kod(() => x.servis.kartAc(p))).toBe('yansima_eski');
    durum.tamam = false;
    const r = x.servis.kartAc(p);
    if (r.tur !== 'kart') throw new Error(`kart bekleniyordu: ${r.tur}`);
    const girdi = { eylem: 'showcase_ek_is_teklifi' as const, tutar: 800_000, etiket: null, baslik: 'Ek sayfalar', gecerlilik: null };
    expect(x.uygulayici.onizle({ oneriId: r.oneriId, girdi })).toMatchObject({ degisiklik: { eylem: 'showcase_ek_is_teklifi' } });
    durum.tamam = true;
    expect(await kod(() => x.uygulayici.onizle({ oneriId: r.oneriId, girdi }))).toBe('onizleme_bayat');
    durum.tamam = null;
    expect(await kod(() => x.uygulayici.onizle({ oneriId: r.oneriId, girdi }))).toBe('onizleme_bayat');
  });
});
