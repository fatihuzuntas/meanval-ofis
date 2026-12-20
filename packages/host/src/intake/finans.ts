// Finans verisi sağlayıcıya gitmez: istemde alan beyaz listesi, metindeki sayılar varsayılan red ile maskelenir,
// modelden gelen finans güncellemeleri atılır (fiyat ve ödeme planı yalnız yerel formdan girilir).
import { INTAKE_ALAN_ADLARI, type IntakeAlanAdi, type IntakeTaslagi } from '@ofis/contracts';
import { katla, type ModelGuncellemesi, type Reddedilen } from './kanit.js';
import { tutarMaskele } from './maske.js';

/** Değeri istemde hiç görünmeyen, modelin güncelleyemediği alanlar. */
export const FINANS_ALANLARI: ReadonlySet<IntakeAlanAdi> = new Set(['fiyat', 'odemePlani']);

export { TUTAR_GIZLI, tutarMaskele } from './maske.js';

function derinMaskele(deger: unknown): unknown {
  if (typeof deger === 'string') return tutarMaskele(deger);
  if (Array.isArray(deger)) return deger.map(derinMaskele);
  if (deger !== null && typeof deger === 'object') {
    return Object.fromEntries(Object.entries(deger).map(([k, v]) => [k, derinMaskele(v)]));
  }
  return deger;
}

type HizmetKalemi = NonNullable<IntakeTaslagi['yenilenenHizmetler']['deger']>[number];

/** İstemde yalnız durumu görünen alanlar: finans alanları ve hizmetin fiyata dahil olma kararı. */
const YALNIZ_DURUM: ReadonlySet<IntakeAlanAdi> = new Set([...FINANS_ALANLARI, 'hizmetFiyataDahil']);

/** İstemde hizmet satırının host üretimi opak kimliği (h1, h2 …): yerel anahtar serbest metindir, sağlayıcıya gitmez. */
const opakKimlik = (sira: number) => `h${sira + 1}`;

/** İstemdeki hizmet kalemi açıkça seçilmiş alanlardan kurulur: anahtar, serbest etiket, sağlayıcı ve tutar cihazda kalır. */
const istemHizmeti = (h: HizmetKalemi, sira: number) => ({
  key: opakKimlik(sira), type: h.type, periodStart: h.periodStart, periodEnd: h.periodEnd,
});

/** İstemdeki taslak: finans alanlarının yalnız durumu, hizmet kalemlerinde seçilmiş alanlar, metinler maskeli. */
export function istemTaslagi(taslak: IntakeTaslagi): Record<string, unknown> {
  const sonuc: Record<string, unknown> = {};
  for (const ad of INTAKE_ALAN_ADLARI) {
    const { deger, kaynak, durum } = taslak[ad];
    if (YALNIZ_DURUM.has(ad)) {
      sonuc[ad] = { durum };
      continue;
    }
    // Hizmet kaleminde serbest metin yok: anahtar yerine opak kimlik gider (model eşleşme için birebir geri yazar).
    const guvenli = ad === 'yenilenenHizmetler' && Array.isArray(deger) ? (deger as HizmetKalemi[]).map(istemHizmeti) : derinMaskele(deger);
    sonuc[ad] = { deger: guvenli, kaynak, durum };
  }
  return sonuc;
}

function nesneMi(d: unknown): d is Record<string, unknown> {
  return typeof d === 'object' && d !== null && !Array.isArray(d);
}

/**
 * Model yanıtındaki opak hizmet kimliğini (istemdeki sıra) yerel anahtara çevirir. Modelin yeni satıra yazdığı anahtar
 * bir yerel anahtarla çakışırsa (model yerel anahtarı görmedi) çakışmayan `hizmet-N` anahtarı verilir.
 */
export function hizmetKimlikleriniCoz(onceki: IntakeTaslagi, guncellemeler: readonly ModelGuncellemesi[]): ModelGuncellemesi[] {
  const yerel = (onceki.yenilenenHizmetler.deger ?? []).map((h) => h.key);
  return guncellemeler.map((g) => {
    if (g.alan !== 'yenilenenHizmetler' || !Array.isArray(g.deger)) return g;
    const kullanilan = new Set([...yerel, ...g.deger.flatMap((h: unknown) => (nesneMi(h) && typeof h['key'] === 'string' ? [h['key']] : []))]);
    const yeniAnahtar = () => {
      let n = yerel.length + 1;
      while (kullanilan.has(`hizmet-${n}`)) n++;
      kullanilan.add(`hizmet-${n}`);
      return `hizmet-${n}`;
    };
    const deger = g.deger.map((h: unknown) => {
      if (!nesneMi(h) || typeof h['key'] !== 'string') return h;
      const sira = yerel.findIndex((_, i) => opakKimlik(i) === h['key']);
      const key = sira >= 0 ? yerel[sira] : yerel.includes(h['key']) ? yeniAnahtar() : h['key'];
      return { ...h, key };
    });
    return { ...g, deger };
  });
}

/**
 * Model güncellemelerinden finans alanlarını ve fiyata dahil kararını atar (model tutarı görmedi; yazdığı tutar uydurmadır).
 * Hizmet kalemlerinde modelin tutarı yok sayılır (null); formdaki tutar `hizmetTutarlariniGeriKoy` ile geri konur.
 */
export function modelFinansSuz(guncellemeler: readonly ModelGuncellemesi[]): { guncellemeler: ModelGuncellemesi[]; reddedilenler: Reddedilen[] } {
  const reddedilenler: Reddedilen[] = [];
  const kalan = guncellemeler.flatMap((g): ModelGuncellemesi[] => {
    // Fiyata dahil kararı da yalnız yerel formdan (CRM'de ayrı hizmet bedelini belirler).
    if ((YALNIZ_DURUM as ReadonlySet<string>).has(g.alan)) {
      reddedilenler.push({ alan: g.alan, neden: 'finans_formda' });
      return [];
    }
    if (g.alan !== 'yenilenenHizmetler' || !Array.isArray(g.deger)) return [g];
    const deger = g.deger.map((h: unknown) => (nesneMi(h) ? { ...h, tutarKurus: null, paraBirimi: null } : h));
    return [{ ...g, deger }];
  });
  return { guncellemeler: kalan, reddedilenler };
}

const eslesmeAnahtari = (h: { type: string; label: string }) => `${h.type}|${katla(h.label)}`;

/**
 * Model hizmet listesini yeniden yazdıysa yerel değerler `yamaUygula`'dan önce geri konur.
 * Aynı `key` (bedelli ya da bedelsiz her satır): tür çelişirse güncelleme reddedilir; tür aynıysa yerel etiket, tutar
 * ve sağlayıcı korunur (model etiketi ve sağlayıcıyı görmez; sağlayıcı yalnız yerelde boşsa modelden alınır).
 * `key` yoksa (ve mevcut başka satırın anahtarı değilse) tek bedelli tür + etiket adayı; birden çok aday belirsizdir,
 * eşleşme yapılmaz. Tutarlı eski kalem yeni listede eşleşmezse güncelleme reddedilir (mevcut liste korunur).
 */
export function hizmetTutarlariniGeriKoy(
  onceki: IntakeTaslagi, guncellemeler: readonly ModelGuncellemesi[],
): { guncellemeler: ModelGuncellemesi[]; reddedilenler: Reddedilen[] } {
  const tum = onceki.yenilenenHizmetler.deger ?? [];
  const reddedilenler: Reddedilen[] = [];
  const kalan = guncellemeler.flatMap((g): ModelGuncellemesi[] => {
    if (g.alan !== 'yenilenenHizmetler' || g.durum !== 'dolu' || !Array.isArray(g.deger) || tum.length === 0) return [g];
    const serbest = new Set<HizmetKalemi>(tum);
    let turCelisti = false;
    const deger = g.deger.map((h: unknown) => {
      if (!nesneMi(h)) return h;
      const tur = h['type'], etiket = h['label'];
      const e = [...serbest].find((x) => x.key === h['key']);
      if (e !== undefined) {
        if (tur !== e.type) turCelisti = true;
        serbest.delete(e);
        // Model null yazarsa yerel dönem tarihleri silinmez; modelin sağlayıcısı kanıtla doğrulanır (yamaUygula).
        return {
          ...h, label: e.label, provider: e.provider ?? h['provider'] ?? null, tutarKurus: e.tutarKurus, paraBirimi: e.paraBirimi,
          periodStart: h['periodStart'] ?? e.periodStart, periodEnd: h['periodEnd'] ?? e.periodEnd,
        };
      }
      if (tum.some((x) => x.key === h['key']) || typeof tur !== 'string' || typeof etiket !== 'string') return h;
      const adaylar = [...serbest].filter((x) => x.tutarKurus !== null && eslesmeAnahtari(x) === eslesmeAnahtari({ type: tur, label: etiket }));
      if (adaylar.length !== 1 || adaylar[0] === undefined) return h;
      serbest.delete(adaylar[0]);
      return { ...h, tutarKurus: adaylar[0].tutarKurus, paraBirimi: adaylar[0].paraBirimi };
    });
    const eslesmeyenBedelli = [...serbest].some((x) => x.tutarKurus !== null);
    if (turCelisti || eslesmeyenBedelli) {
      reddedilenler.push({ alan: g.alan, neden: turCelisti ? 'hizmet_turu_celisti' : 'hizmet_tutari_eslesmedi' });
      return [];
    }
    return [{ ...g, deger }];
  });
  return { guncellemeler: kalan, reddedilenler };
}
