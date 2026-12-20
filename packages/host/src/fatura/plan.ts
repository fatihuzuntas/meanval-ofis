// Saf fatura kart planı: kuyruk sınıflarından `fatura_taslagi` (alacak başına) ve `fatura_kesim` (taslak fatura
// başına) kartları. Geçmiş ödemeler kart seli yapmasın diye ödenmiş alacakta yalnız başlangıç gününden sonra
// ödenenler, açık alacakta yalnız 30 gün içinde vadesi gelenler kart açar. Elle açılan kartta bu koşullar aranmaz.
import { FATURA_BIRLESEBILIR_AZAMI, FaturaBelgeTuruSemasi, type FaturaEylemi, type FaturaTaslagiVerisi } from '@ofis/contracts';
import { gunFarki } from '../finans/tarih.js';
import type { KartTaslagi } from '../oneri/depo.js';
import { elleUygun, faturaAlacaklari, type FaturaAlacagi, type FaturaKuyrukGirdisi } from './kuyruk.js';

export const FATURA_VADE_PENCERESI_GUN = 30;
export const taslakAnahtari = (odemeId: string): string => `fatura:alacak:${odemeId}`;
export const kesimAnahtari = (faturaId: string): string => `fatura:kesim:${faturaId}`;

const eylemler = (...e: [FaturaEylemi, ...FaturaEylemi[]]) => ({ eylem: e[0], eylemler: e });
const pencerede = (a: FaturaAlacagi, bugun: string): boolean => gunFarki(a.odeme.vade, bugun) <= FATURA_VADE_PENCERESI_GUN;

/** Belgesiz, muaf değil (varsayılanla da), tutarlı, müşterisi arşivsiz; doğrulama nedeni (ilişki dahil) yok. */
function otomatikUygun(a: FaturaAlacagi): boolean {
  return a.fatura === null && !a.muaf && !a.varsayilanMuaf && a.neden === null && a.sinif !== 'dogrulanacak'
    && a.musteri !== null && a.musteri.arsiv_at === null && a.musteri.silindi_at === null && a.musteri.iliski === 'dogrudan';
}

function zamanda(a: FaturaAlacagi, bugun: string, baslangic: string): boolean {
  return a.odeme.durum === 'odendi' ? a.odeme.odeme_tarihi !== null && a.odeme.odeme_tarihi > baslangic : pencerede(a, bugun);
}

/** Birleşebilir satırlarda açıklama kısa tutulur: her kart 20 alacağı taşır, `oneri.liste` IPC bütçesini aşmasın. */
export const BIRLESEBILIR_ACIKLAMA_AZAMI = 120;
const alacakOzeti = (a: FaturaAlacagi, azami = 500) => ({
  odemeId: a.odeme.id, aciklama: a.odeme.aciklama.slice(0, azami), tutarKurus: a.odeme.tutar_kurus ?? 0, vade: a.odeme.vade,
});

export function faturaPlani(g: FaturaKuyrukGirdisi, kartBaslangicGunu: string, elleOdemeler: ReadonlySet<string>): KartTaslagi[] {
  const alacaklar = faturaAlacaklari(g);
  const kartlar: KartTaslagi[] = [];
  // Birleşebilir adaylar müşteri + para birimine göre bir kez gruplanıp sıralanır (kart başına tarama yok).
  const gruplar = new Map<string, FaturaAlacagi[]>();
  for (const b of alacaklar) {
    if (!otomatikUygun(b) || !pencerede(b, g.bugun) || (b.odeme.tutar_kurus ?? 0) <= 0) continue;
    const anahtar = `${b.odeme.musteri_id}|${b.odeme.para_birimi}`;
    const grup = gruplar.get(anahtar);
    if (grup === undefined) gruplar.set(anahtar, [b]);
    else grup.push(b);
  }
  for (const grup of gruplar.values()) {
    grup.sort((x, y) => (x.odeme.vade < y.odeme.vade ? -1 : x.odeme.vade > y.odeme.vade ? 1 : x.odeme.id < y.odeme.id ? -1 : 1));
  }
  for (const a of alacaklar) {
    const o = a.odeme;
    // Etkin karar "gerekmez" ise (varsayılan ya da elle) eski elle açılış kaydı kart açmaz.
    const elle = elleOdemeler.has(o.id) && elleUygun(a) && !a.varsayilanMuaf;
    if (!elle && !(otomatikUygun(a) && zamanda(a, g.bugun, kartBaslangicGunu))) continue;
    if (!a.muaf && (o.tutar_kurus === null || o.tutar_kurus < 1)) continue;
    // Birleşebilir: aynı müşteri ve para biriminde, vadesi pencerede, kendiliğinden uygun diğer alacaklar.
    const birlesebilir = a.muaf ? [] : (gruplar.get(`${o.musteri_id}|${o.para_birimi}`) ?? [])
      .slice(0, FATURA_BIRLESEBILIR_AZAMI + 1).filter((b) => b.odeme.id !== o.id).slice(0, FATURA_BIRLESEBILIR_AZAMI)
      .map((b) => alacakOzeti(b, BIRLESEBILIR_ACIKLAMA_AZAMI));
    const veri: FaturaTaslagiVerisi = {
      tur: 'fatura_taslagi',
      ...(a.muaf ? eylemler('showcase_fatura_gerekmez_kaldir') : eylemler('showcase_fatura_taslak', 'showcase_fatura_gerekmez')),
      ...alacakOzeti(a), tutarKurus: o.tutar_kurus !== null && o.tutar_kurus > 0 ? o.tutar_kurus : null,
      paraBirimi: o.para_birimi, odemeTarihi: o.odeme_tarihi, elle, muaf: a.muaf, birlesebilir,
    };
    const kanit = a.muaf ? 'Elle açıldı; alacak "fatura gerekmez" işaretli.'
      : o.durum === 'odendi' ? 'Ödenmiş alacağın faturası kesilmedi.' : 'Vadesi yaklaşan alacağın faturası hazırlanmadı.';
    // Ad yalnız yerel kart tablosunda; olay yüküne girmez.
    kartlar.push({ dedupeKey: taslakAnahtari(o.id), musteriId: o.musteri_id, hizmetId: o.hizmet_id, varlik: a.musteri?.ad ?? null,
      veri, kanitOzeti: kanit });
  }
  const musteriler = new Map(g.musteriler.map((m) => [m.id, m]));
  const faturaOdemeleri = new Map<string, string[]>();
  for (const o of g.odemeler) {
    if (o.fatura_id === null || o.silindi_at !== null) continue;
    const liste = faturaOdemeleri.get(o.fatura_id);
    if (liste === undefined) faturaOdemeleri.set(o.fatura_id, [o.id]);
    else liste.push(o.id);
  }
  for (const f of g.faturalar) {
    if (f.silindi_at !== null || f.durum !== 'taslak' || f.toplam_kurus < 1) continue;
    const odemeIdleri = [...(faturaOdemeleri.get(f.id) ?? [])].sort().slice(0, 50);
    kartlar.push({
      dedupeKey: kesimAnahtari(f.id), musteriId: f.musteri_id, hizmetId: null, varlik: musteriler.get(f.musteri_id)?.ad ?? null,
      veri: {
        tur: 'fatura_kesim', ...eylemler('showcase_fatura_kesildi', 'showcase_fatura_iptal'), faturaId: f.id,
        belgeTuru: FaturaBelgeTuruSemasi.catch('e_arsiv').parse(f.tur), tutarKurus: f.toplam_kurus,
        paraBirimi: f.para_birimi, odemeIdleri, not: f.not_metni?.slice(0, 500) ?? null,
      },
      kanitOzeti: 'Taslak fatura kesilmeyi bekliyor.',
    });
  }
  return kartlar;
}
