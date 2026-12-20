import { z } from 'zod';

export const GizlilikSinifiSemasi = z.enum(['is', 'ozel', 'finans', 'saglik']);
export type GizlilikSinifi = z.infer<typeof GizlilikSinifiSemasi>;

export const SinifliAlanSemasi = z.strictObject({
  sinif: GizlilikSinifiSemasi,
  deger: z.json(),
});

export type Cikis =
  | 'aiPrompt' | 'telegram' | 'macBildirim' | 'log' | 'panel' | 'kayitModuPanel'
  // Meanval Cep: `mobil` telefon ekranı (panel satırı), `mobilBildirim` kilit ekranı push'u (§12).
  | 'mobil' | 'mobilBildirim';

// İzin ham alan içindir. 'is' için görev kapsamı ve v3 kanal kuralları geçerlidir.
export const CIKIS_MATRISI = {
  is: {
    aiPrompt: true, telegram: true, macBildirim: true, log: true, panel: true, kayitModuPanel: true,
    mobil: true, mobilBildirim: true,
  },
  // Açık not ataması, Telegram özeti ve Mac başlığı ayrı görünümlerdir.
  ozel: {
    aiPrompt: false, telegram: false, macBildirim: false, log: false, panel: true, kayitModuPanel: false,
    mobil: true, mobilBildirim: false,
  },
  // AI yalnızca hash'e bağlı, tek kullanımlık soru önizlemesini alır.
  finans: {
    aiPrompt: false, telegram: false, macBildirim: false, log: false, panel: true, kayitModuPanel: false,
    mobil: true, mobilBildirim: false,
  },
  // Telegram nötr hatırlatma, Mac nötr metin veya açık ayarla ad alır.
  saglik: {
    aiPrompt: false, telegram: false, macBildirim: false, log: false, panel: true, kayitModuPanel: false,
    mobil: true, mobilBildirim: false,
  },
} as const satisfies Record<GizlilikSinifi, Record<Cikis, boolean>>;

export function cikisaIzinVarMi(sinif: unknown, cikis: Cikis): boolean {
  const dogrulanan = GizlilikSinifiSemasi.safeParse(sinif);
  return dogrulanan.success && CIKIS_MATRISI[dogrulanan.data][cikis] === true;
}

export type SunumSecenek = {
  kayitModu: boolean;
  takmaAdlar: Readonly<Record<string, string>>;
};

const TurkceHarfler: Readonly<Record<string, string>> = {
  c: 'cç', g: 'gğ', i: 'iıİI', o: 'oö', s: 'sş', u: 'uü',
};

const TurkceAscii: Readonly<Record<string, string>> = {
  ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u',
};

function adAnahtari(metin: string): string {
  return metin.normalize('NFC').toLocaleLowerCase('tr').replace(/[ \t_-]+/g, ' ');
}

function sadeAd(anahtar: string): string {
  return anahtar.replace(/[çğıöşü]/g, harf => TurkceAscii[harf] ?? harf);
}

function camelCaseAyir(ad: string): string {
  return ad.replace(/([\p{Ll}\p{N}])(?=\p{Lu})|(\p{Lu})(?=\p{Lu}\p{Ll})/gu, '$1$2 ');
}

// Sistem opak kimliği (host `opakAd.ts` biçimi `tur-N`): sözlükte anahtar değilse gerçek ad taşımaz.
const OPAK_KIMLIK = /^(?:hesap|rutin|calisan|mcp|kurum|oda|proje)-\d+$/;

/** Contracts şemalarından türetilen bilinen enum/literal değerleri ve alan adları (`semaKumeleri.ts`). */
export type SemaKumeleri = { degerler: ReadonlySet<string>; anahtarlar: ReadonlySet<string> };
const BOS_KUMELER: SemaKumeleri = { degerler: new Set(), anahtarlar: new Set() };
// Bağlanmamışsa (paket kökü yüklenmedi) muafiyet yoktur: her değer ve anahtar eşlenir (fail-closed).
let semaKaynagi: () => SemaKumeleri = () => BOS_KUMELER;

/** `semaKumeleri.ts` paket kökü yüklenirken çağırır; döngüsel içe aktarmayı önler. */
export function sunumSemaKaynagiBagla(kaynak: () => SemaKumeleri): void {
  semaKaynagi = kaynak;
}

type Uygulayici = {
  /** Serbest metin eşlemesi. */
  metin: (metin: string) => string;
  /** Metnin tamamı (normalize: büyük/küçük harf, Türkçe İ/ı, slug) sözlükteki bir gerçek ada denk mi. */
  tamAdMi: (metin: string) => boolean;
};

function uygulayiciKur(takmaAdlar: SunumSecenek['takmaAdlar']): Uygulayici {
  const tam = new Map<string, string>();
  const sade = new Map<string, string>();
  const varyantlar = new Set<string>();
  for (const [ad, takmaAd] of Object.entries(takmaAdlar)) {
    const temizAd = ad.normalize('NFC').trim();
    const anahtar = adAnahtari(temizAd);
    const varyant = sadeAd(adAnahtari(camelCaseAyir(temizAd)));
    const bitisik = varyant.replaceAll(' ', '');
    if (bitisik.length === 0) continue;
    tam.set(anahtar, takmaAd);
    varyantlar.add(varyant);
    if (!sade.has(bitisik)) sade.set(bitisik, takmaAd);
  }
  if (varyantlar.size === 0) return { metin: m => m, tamAdMi: () => false };
  const tamBul = (metin: string): string | undefined => {
    const anahtar = adAnahtari(metin);
    return tam.get(anahtar) ?? sade.get(sadeAd(anahtar).replaceAll(' ', ''));
  };

  const kelime = '[\\p{L}\\p{M}\\p{N}]';
  const desenler = [...varyantlar]
    .map(ad => ({ ad, uzunluk: Array.from(ad.replaceAll(' ', '')).length }))
    .sort((a, b) => b.uzunluk - a.uzunluk || b.ad.length - a.ad.length)
    .map(({ ad, uzunluk }) => {
      const parca = Array.from(ad, harf => {
        if (harf === ' ') return '[-_ \\t]*';
        const grup = TurkceHarfler[harf];
        return grup ? `[${grup}]` : harf.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
      }).join('');
      // Uzun ad kelime içinde de eşlenir (Türkçe ek: "Meanvalde"); kısa ad yalnız sözcük sınırında.
      return uzunluk <= 4 ? `(?<!${kelime})${parca}(?!${kelime})` : parca;
    });
  const desen = new RegExp(desenler.join('|'), 'giu');
  const takmalar = new Set(Object.values(takmaAdlar));

  const metinSun = (metin: string): string => {
    const nfc = metin.normalize('NFC');
    // Zaten takma ad ya da opak kimlik olan değer yeniden eşlenmez ("Proje 2" → "Proje 1 2" olmasın).
    if (tamBul(nfc.trim()) === undefined && (takmalar.has(nfc) || OPAK_KIMLIK.test(nfc))) return nfc;
    return nfc.replace(desen, eslesme => tamBul(eslesme) ?? eslesme);
  };
  return { metin: metinSun, tamAdMi: metin => tamBul(metin.normalize('NFC').trim()) !== undefined };
}

// Derlenmiş desen sözlük nesnesi başına önbelleklenir (host sözlüğü dondurulmuş ve önbellekli).
const uygulayicilar = new WeakMap<object, Uygulayici>();

function uygulayiciAl(takmaAdlar: SunumSecenek['takmaAdlar']): Uygulayici {
  let uygulayici = uygulayicilar.get(takmaAdlar);
  if (uygulayici === undefined) {
    uygulayici = uygulayiciKur(takmaAdlar);
    uygulayicilar.set(takmaAdlar, uygulayici);
  }
  return uygulayici;
}

/** Tek dizgeye takma ad uygulayan işlev; yapı bilen sunumlar (ör. sahne) yalnız ad alanlarına uygular. */
export function takmaAdUygulayici(takmaAdlar: SunumSecenek['takmaAdlar']): (metin: string) => string {
  return uygulayiciAl(takmaAdlar).metin;
}

export function sunum(veri: unknown, { kayitModu, takmaAdlar }: SunumSecenek): unknown {
  if (!kayitModu) return veri;
  const gizli = Symbol('gizli');
  const { metin: takmaAdUygula, tamAdMi } = uygulayiciAl(takmaAdlar);
  const sema = semaKaynagi();
  // Şema muafiyeti (bilinen enum değeri, bilinen alan adı) yalnız adı İÇEREN ama ada EŞİT OLMAYAN dizgeyi
  // korur ('proje_kurulumu_bekliyor', 'projeler'). Tamamı normalize haliyle sözlükteki bir gerçek ada denk
  // dizge her zaman takma ada iner: `kurumId: 'meanval'` kurum adını açmasın. Bedeli: 'proje' klasöründe
  // enum `tur: 'proje'` da takma ada döner; fail-closed, şema düzgünlüğünden önce gelir.
  const muaf = (kume: ReadonlySet<string>, metin: string): boolean => kume.has(metin) && !tamAdMi(metin);
  const anahtarSun = (anahtar: string): string => (muaf(sema.anahtarlar, anahtar) ? anahtar : takmaAdUygula(anahtar));
  const gorulenler = new WeakMap<object, object>();

  function donustur(deger: unknown): unknown {
    // Küme dışı ya da ada eşit dizge serbest metin kuralına düşer.
    if (typeof deger === 'string') return muaf(sema.degerler, deger) ? deger : takmaAdUygula(deger);
    if (deger === null || typeof deger !== 'object') return deger;

    if ('sinif' in deger && deger.sinif !== 'is') return gizli;

    const gorulen = gorulenler.get(deger);
    if (gorulen) return gorulen;
    if (Array.isArray(deger)) {
      const sonuc: unknown[] = [];
      gorulenler.set(deger, sonuc);
      for (const oge of deger) {
        const sunulan = donustur(oge);
        if (sunulan !== gizli) sonuc.push(sunulan);
      }
      return sonuc;
    }

    const sonuc: Record<string, unknown> = {};
    gorulenler.set(deger, sonuc);
    for (const [anahtar, alan] of Object.entries(deger)) {
      const etiket = anahtar === 'sinif';
      const sunulan = etiket ? 'is' : donustur(alan);
      if (sunulan === gizli) continue;
      const takmaAnahtar = etiket ? anahtar : anahtarSun(anahtar);
      let sonucAnahtari = takmaAnahtar;
      for (let sira = 2; Object.hasOwn(sonuc, sonucAnahtari); sira++) {
        sonucAnahtari = `${takmaAnahtar} (${sira})`;
      }
      Object.defineProperty(sonuc, sonucAnahtari, {
        value: sunulan,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return sonuc;
  }

  const sonuc = donustur(veri);
  return sonuc === gizli ? undefined : sonuc;
}
