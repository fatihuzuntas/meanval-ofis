// Model yamasını taslağa işleyen saf katman. Değer uydurmaya karşı savunma burada:
// her 'dolu'/'sonra' güncelleme kullanıcı metninden birebir alıntı (kanıt) taşımalıdır; tutar, tarih ve
// kimlik alanları kanıt metniyle çapraz doğrulanır. Doğrulanamayan değer taslağa girmez (alan eksik kalır).
import {
  IntakeAlanDegerSemalari, IntakeAlanAdiSemasi, type IntakeAlanAdi, type IntakeAlanDurumu, type IntakeKaynak,
  type IntakeTaslagi,
} from '@ofis/contracts';
import { TUTAR_GIZLI, tutarMaskele } from './maske.js';
import { goreceTarih, metinTarihleri } from './tarih.js';

export interface ModelGuncellemesi {
  alan: string;
  deger?: unknown;
  durum: 'dolu' | 'sonra' | 'uygulanmaz';
  kanit?: string | undefined;
}

export interface Reddedilen { alan: string; neden: string }
export interface TarihCevirisi { alan: string; metin: string; tarih: string }
export interface YamaSonucu {
  taslak: IntakeTaslagi;
  reddedilenler: Reddedilen[];
  tarihCevirileri: TarihCevirisi[];
}
export interface YamaBaglami {
  /** Oturumdaki tüm kullanıcı mesajları (redakte). */
  kullaniciMetni: string;
  /** Son kullanıcı mesajı; mevcut dolu değeri ancak bunda geçen kanıtla değiştirebilir. */
  sonMesaj: string;
  simdiMs: number;
  /** Hizmet tutarları modelden değil formdan geri kondu: para kanıtı aranmaz. */
  formTutarlari?: boolean;
  /**
   * Kanıtın arandığı metinler, mesaj mesaj: her kullanıcı mesajının hamı ve sağlayıcıya gösterilen maskeli biçimi.
   * Alıntı tek bir metnin içinde kalmalı (mesaj sınırını aşamaz); gösterilmemiş maske biçimi verilmez.
   */
  kanitMetinleri?: readonly string[];
  /** Son mesajın hamı ve gösterilen biçimi. */
  sonKanitMetinleri?: readonly string[];
}

type Yazilabilir = Record<IntakeAlanAdi, { deger: unknown; kaynak: IntakeKaynak; durum: IntakeAlanDurumu }>;

const TURKCE_ASCII: Readonly<Record<string, string>> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Büyük/küçük harf, aksan ve boşluk farkını yok sayan karşılaştırma biçimi. */
export function katla(metin: string): string {
  return metin.normalize('NFC').toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, (h) => TURKCE_ASCII[h] ?? h)
    .replace(/\s+/g, ' ').trim();
}

function rakamlar(metin: string): string {
  return metin.replace(/\D/g, '');
}

const SAYI = String.raw`(?<![\p{L}\d.,−-])([−-]?\d+(?:[.,]\d+)*)(?:\s*(bin|milyon|k)\b)?(?![\d−-]|[.,]\d)`;
const PARA = String.raw`(?:turk lirasi|abd dolari|amerikan dolari|try|tl|usd|eur|euro|avro|[₺€])`;
const BIRIMLER: Readonly<Record<string, string>> = {
  try: 'TRY', tl: 'TRY', 'turk lirasi': 'TRY', '₺': 'TRY',
  usd: 'USD', 'abd dolari': 'USD', 'amerikan dolari': 'USD',
  eur: 'EUR', euro: 'EUR', avro: 'EUR', '€': 'EUR',
};

function sayiCoz(ham: string, ek?: string): number | undefined {
  const normalize = ham.replace('−', '-');
  const ondalik = /([.,]\d{1,2})$/.exec(normalize)?.[0];
  const tam = ondalik === undefined ? normalize : normalize.slice(0, -ondalik.length);
  const grup = tam.includes('.') ? '.' : ',';
  if (!/^-?\d+$/.test(tam) &&
    (!/^-?\d{1,3}(?:[.,]\d{3})+$/.test(tam) || tam.includes(grup === '.' ? ',' : '.') || ondalik?.[0] === grup)) {
    return undefined;
  }
  const deger = Number(tam.replace(/[.,]/g, '') + (ondalik?.replace(',', '.') ?? ''));
  const carpan = ek === 'milyon' ? 1_000_000 : ek === undefined ? 1 : 1000;
  const kurus = Math.round(deger * carpan * 100);
  return Number.isSafeInteger(kurus) ? kurus / 100 : undefined;
}

/** Üç basamaklı ayraç binliktir; her sayı tek biçimde çözümlenir. */
export function metinSayilari(metin: string): Set<number> {
  const sonuc = new Set<number>();
  for (const eslesme of katla(metin).matchAll(new RegExp(SAYI, 'gu'))) {
    const sayi = sayiCoz(eslesme[1] ?? '', eslesme[2]);
    if (sayi !== undefined) sonuc.add(sayi);
  }
  return sonuc;
}

function paraKanitlari(kanit: string): Map<number, Set<string>> {
  const metin = katla(kanit);
  const sonuc = new Map<number, Set<string>>();
  function ekle(ham: string | undefined, ek: string | undefined, birim: string | undefined) {
    const sayi = sayiCoz(ham ?? '', ek);
    const para = birim === undefined ? undefined : BIRIMLER[birim];
    if (sayi === undefined || para === undefined) return;
    const bulunan = sonuc.get(sayi) ?? new Set<string>();
    bulunan.add(para);
    sonuc.set(sayi, bulunan);
  }
  for (const m of metin.matchAll(new RegExp(`${SAYI}\\s*(${PARA})(?![\\p{L}\\d])`, 'gu'))) ekle(m[1], m[2], m[3]);
  // Sembol veya kod tutarın önünde de olabilir.
  const onceSayi = new RegExp(`${SAYI}\\s*$`, 'u');
  for (const m of metin.matchAll(new RegExp(`(?<![\\p{L}\\d])(${PARA})\\s+${SAYI}`, 'gu'))) {
    if (!onceSayi.test(metin.slice(0, m.index))) ekle(m[2], m[3], m[1]);
  }
  for (const m of metin.matchAll(new RegExp(`([₺€])${SAYI}`, 'gu'))) ekle(m[2], m[3], m[1]);
  return sonuc;
}

function paraSorunu(deger: unknown, kanit: string, sayilar: Set<number>): string | undefined {
  const paralar = paraKanitlari(kanit);
  for (const satir of Array.isArray(deger) ? deger : [deger]) {
    if (typeof satir !== 'object' || satir === null || !('tutarKurus' in satir) || typeof satir.tutarKurus !== 'number') continue;
    const sayi = satir.tutarKurus / 100;
    if (!sayilar.has(sayi)) return 'tutar_kanitsiz';
    const eslesen = paralar.get(sayi);
    if (!('paraBirimi' in satir) || typeof satir.paraBirimi !== 'string' ||
        eslesen?.size !== 1 || !eslesen.has(satir.paraBirimi)) {
      return 'para_birimi_kanitsiz';
    }
  }
  return undefined;
}

const TARIH_ANAHTARLARI = new Set(['vade', 'periodStart', 'periodEnd', 'tarih', 'baslangic', 'bitis']);
const TAM_METIN_ALANLARI = new Set<string>(['musteriAd', 'firma', 'email', 'customerId']);

function esit(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Göreli tarih ifadelerini mutlak tarihe çevirir (Europe/Istanbul); çevrilenleri bildirir. */
function tarihleriCoz(alan: string, deger: unknown, anahtar: string, simdiMs: number, cikti: TarihCevirisi[]): unknown {
  if (typeof deger === 'string' && TARIH_ANAHTARLARI.has(anahtar) && !/^\d{4}-\d{2}-\d{2}$/.test(deger)) {
    const t = goreceTarih(deger, simdiMs);
    if (t === undefined) return deger;
    cikti.push({ alan, metin: deger, tarih: t });
    return t;
  }
  if (Array.isArray(deger)) return deger.map((o) => tarihleriCoz(alan, o, anahtar, simdiMs, cikti));
  if (deger !== null && typeof deger === 'object') {
    return Object.fromEntries(Object.entries(deger).map(([k, v]) => [k, tarihleriCoz(alan, v, k, simdiMs, cikti)]));
  }
  return deger;
}

function yapraklar(deger: unknown, anahtar: string, cikti: { anahtar: string; deger: unknown }[]): void {
  if (Array.isArray(deger)) deger.forEach((o) => yapraklar(o, anahtar, cikti));
  else if (deger !== null && typeof deger === 'object') {
    for (const [k, v] of Object.entries(deger)) yapraklar(v, k, cikti);
  } else cikti.push({ anahtar, deger });
}

/** Kanıt, değeri desteklemiyorsa gerekçe; destekliyorsa undefined. */
function kanitSorunu(
  alan: IntakeAlanAdi, deger: unknown, kanit: string, kullaniciMetni: string, simdiMs: number, paraAra: boolean,
  mevcut: unknown = null,
): string | undefined {
  const kullanici = katla(kullaniciMetni);
  const sayilar = metinSayilari(kanit);
  const paraHatasi = paraAra ? paraSorunu(deger, kanit, sayilar) : undefined;
  if (paraHatasi !== undefined) return paraHatasi;
  const tarihler = metinTarihleri(kanit, simdiMs);
  for (const [yeni, eski] of parcalar(alan, deger, mevcut)) {
    const sorun = yaprakSorunu(alan, yeni, eski, kullaniciMetni, kullanici, sayilar, tarihler);
    if (sorun !== undefined) return sorun;
  }
  return undefined;
}

/** Hizmet satırı aynı `key`'li eski satırla, diğer alanlar bütün eski değerle karşılaştırılır. */
function parcalar(alan: IntakeAlanAdi, deger: unknown, mevcut: unknown): [unknown, unknown][] {
  if (alan !== 'yenilenenHizmetler' || !Array.isArray(deger)) return [[deger, mevcut]];
  const eskiler: unknown[] = Array.isArray(mevcut) ? mevcut : [];
  const anahtar = (h: unknown) => (typeof h === 'object' && h !== null && 'key' in h ? h.key : undefined);
  return deger.map((h) => [h, eskiler.find((e) => anahtar(e) !== undefined && anahtar(e) === anahtar(h)) ?? null]);
}

function yaprakSorunu(
  alan: IntakeAlanAdi, deger: unknown, mevcut: unknown, kullaniciMetni: string, kullanici: string,
  sayilar: Set<number>, tarihler: Set<string>,
): string | undefined {
  const ham: { anahtar: string; deger: unknown }[] = [];
  yapraklar(deger, alan, ham);
  // Aynı yerde (aynı hizmet satırı, aynı alan) taslakta zaten olan yaprak yeni bilgi değildir: kanıt aranmaz.
  const onceki: { anahtar: string; deger: unknown }[] = [];
  yapraklar(mevcut, alan, onceki);
  const bilinen = new Set(onceki.map((y) => `${y.anahtar}\u0000${JSON.stringify(y.deger)}`));

  for (const { anahtar, deger: d } of ham) {
    if (d === null || d === undefined || bilinen.has(`${anahtar}\u0000${JSON.stringify(d)}`)) continue;
    if (TARIH_ANAHTARLARI.has(anahtar) && typeof d === 'string' && !tarihler.has(d)) return 'tarih_kanitsiz';
    if (anahtar === 'gun' && typeof d === 'number' && !sayilar.has(d)) return 'sayi_kanitsiz';
    if (typeof d !== 'string') continue;
    const tamMetin = (TAM_METIN_ALANLARI.has(alan) && anahtar === alan)
      || (alan === 'domain' && anahtar === 'alanAdi') || (alan === 'proje' && (anahtar === 'yerelKlasor' || anahtar === 'repo'))
      || (alan === 'yenilenenHizmetler' && anahtar === 'provider');
    if (tamMetin && !kullanici.includes(katla(d))) return 'metin_kanitsiz';
    if (alan === 'telefon') {
      const r = rakamlar(d), k = rakamlar(kullaniciMetni);
      if (r.length < 7 || !k.includes(r.slice(-10))) return 'metin_kanitsiz';
    }
  }
  return undefined;
}

/** Model maskeli metni gördüğü için `[tutar gizli]` işaretini değere kopyalayabilir; böyle değer taslağa girmez. */
function maskeliMi(deger: unknown): boolean {
  const ham: { anahtar: string; deger: unknown }[] = [];
  yapraklar(deger, '', ham);
  return ham.some(({ deger: d }) => typeof d === 'string' && katla(d).includes(TUTAR_GIZLI));
}

function birebirMi(deger: unknown, kanit: string | undefined): boolean {
  if (kanit === undefined) return false;
  const t = typeof deger;
  return (t === 'string' || t === 'number' || t === 'boolean') && katla(kanit).includes(katla(String(deger)));
}

export function yamaUygula(onceki: IntakeTaslagi, guncellemeler: readonly ModelGuncellemesi[], b: YamaBaglami): YamaSonucu {
  const taslak = structuredClone(onceki) as Yazilabilir;
  const reddedilenler: Reddedilen[] = [];
  const tarihCevirileri: TarihCevirisi[] = [];
  // Model maskeli metni görür; birebir alıntısı `[tutar gizli]` içerebilir. Kanıt ham ve gösterilen biçimde aranır.
  const kullanici = (b.kanitMetinleri ?? [b.kullaniciMetni, tutarMaskele(b.kullaniciMetni)]).map(katla);
  const son = (b.sonKanitMetinleri ?? [b.sonMesaj, tutarMaskele(b.sonMesaj)]).map(katla);
  const icinde = (metinler: readonly string[], k: string) => metinler.some((m) => m.includes(k));
  const reddet = (alan: string, neden: string) => reddedilenler.push({ alan, neden });

  for (const g of guncellemeler) {
    const ad = IntakeAlanAdiSemasi.safeParse(g.alan);
    if (!ad.success) { reddet(g.alan, 'bilinmeyen_alan'); continue; }
    const alan = ad.data;
    const mevcut = taslak[alan];
    const kanit = g.kanit === undefined ? '' : katla(g.kanit);

    if (g.durum === 'uygulanmaz') {
      if (mevcut.durum === 'dolu') { reddet(alan, 'dolu_alan_uygulanmaz_olamaz'); continue; }
      taslak[alan] = { deger: null, kaynak: 'cikarim', durum: 'uygulanmaz' };
      continue;
    }
    if (kanit.length === 0 || !icinde(kullanici, kanit)) { reddet(alan, 'kanit_yok'); continue; }

    if (g.durum === 'sonra') {
      if (mevcut.durum === 'dolu') { reddet(alan, 'dolu_alan_sonra_olamaz'); continue; }
      taslak[alan] = { deger: null, kaynak: 'kullanici', durum: 'sonra' };
      continue;
    }

    if (g.deger === null || g.deger === undefined) { reddet(alan, 'bos_deger'); continue; }
    const cozulmus = tarihleriCoz(alan, g.deger, alan, b.simdiMs, tarihCevirileri);
    const s = IntakeAlanDegerSemalari[alan].safeParse(cozulmus);
    if (!s.success) { reddet(alan, 'sema'); continue; }
    if (Array.isArray(s.data) && s.data.length === 0) { reddet(alan, 'bos_deger'); continue; }
    if (maskeliMi(s.data)) { reddet(alan, 'maskeli_deger'); continue; }
    const sorun = kanitSorunu(alan, s.data, g.kanit ?? '', b.kullaniciMetni, b.simdiMs,
      !(b.formTutarlari === true && alan === 'yenilenenHizmetler'), mevcut.deger);
    if (sorun !== undefined) { reddet(alan, sorun); continue; }
    if (mevcut.durum === 'dolu' && !esit(mevcut.deger, s.data) && !icinde(son, kanit)) {
      reddet(alan, 'celiski_son_mesajda_kanitsiz');
      continue;
    }
    taslak[alan] = { deger: s.data, kaynak: birebirMi(s.data, g.kanit) ? 'kullanici' : 'cikarim', durum: 'dolu' };
  }
  // Reddedilen alanın çevirisi taslağa girmediği için bildirimden de düşer.
  const reddedilenAlanlar = new Set(reddedilenler.map((r) => r.alan));
  return {
    taslak: taslak as unknown as IntakeTaslagi, reddedilenler,
    tarihCevirileri: tarihCevirileri.filter((t) => !reddedilenAlanlar.has(t.alan)),
  };
}

/** Form yolu (0 token): kullanıcının yazdığı değerler kanıt gerektirmez, şemayla doğrulanır. */
export function formUygula(
  onceki: IntakeTaslagi, alanlar: Readonly<Record<string, unknown>>,
  isaretler: Readonly<Record<string, 'sonra' | 'uygulanmaz'>>, simdiMs: number,
): YamaSonucu {
  const taslak = structuredClone(onceki) as Yazilabilir;
  const reddedilenler: Reddedilen[] = [];
  const tarihCevirileri: TarihCevirisi[] = [];
  for (const [adi, durum] of Object.entries(isaretler)) {
    const ad = IntakeAlanAdiSemasi.safeParse(adi);
    if (!ad.success) reddedilenler.push({ alan: adi, neden: 'bilinmeyen_alan' });
    // Dolu alanda işaret değeri (ör. bütün hizmet satırlarını) siler; düzeltme formu bunu göndermez.
    else if (taslak[ad.data].durum === 'dolu') reddedilenler.push({ alan: adi, neden: `dolu_alan_${durum}_olamaz` });
    else taslak[ad.data] = { deger: null, kaynak: 'kullanici', durum };
  }
  for (const [adi, ham] of Object.entries(alanlar)) {
    const ad = IntakeAlanAdiSemasi.safeParse(adi);
    if (!ad.success) { reddedilenler.push({ alan: adi, neden: 'bilinmeyen_alan' }); continue; }
    if (ham === null) { taslak[ad.data] = { deger: null, kaynak: 'kullanici', durum: 'bilinmiyor' }; continue; }
    const cevirilen: TarihCevirisi[] = [];
    const s = IntakeAlanDegerSemalari[ad.data].safeParse(tarihleriCoz(adi, ham, adi, simdiMs, cevirilen));
    if (!s.success) { reddedilenler.push({ alan: adi, neden: 'sema' }); continue; }
    taslak[ad.data] = { deger: s.data, kaynak: 'kullanici', durum: 'dolu' };
    tarihCevirileri.push(...cevirilen);
  }
  return { taslak: taslak as unknown as IntakeTaslagi, reddedilenler, tarihCevirileri };
}
