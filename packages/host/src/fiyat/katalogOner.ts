// Sürüm 1 katalog türetimi (saf, deterministik). Kaynak yalnız kullanıcının kalibrasyon cevaplarıdır: cevaplı
// senaryo hücresi `senaryo`, aynı kalemde iki karmaşıklık cevaplıysa çıkan karmaşıklık oranlarıyla doldurulan
// hücre `oran`, kalanlar `yok`. Senaryo isteğe bağlı (hepsi boşsa ek iş yalnız eforla fiyatlanır). Hiçbir alanın
// varsayılanı yok; eksik alan varsa öneri üretilmez.
import {
  KalibrasyonGirdisiSemasi, REFERANS_SENARYOLAR, type KalibrasyonGirdisi, type Karmasiklik, type Katalog,
  type KatalogHucresi, type SenaryoKontrolSatiri,
} from '@ofis/contracts';
import { HUCRE_KALEMLERI, KARMASIKLIK_SIRASI, hucreAnahtari, hucreBandi } from './bant.js';
import { fiyatHesapla } from './motor.js';
import { bolYuvarla, carpBol, medyan } from './sayi.js';

export type KatalogOneriSonucu =
  | { tur: 'eksik'; eksikler: string[] }
  | { tur: 'oneri'; katalog: Katalog; senaryoKontrol: SenaryoKontrolSatiri[] };

const ZORUNLU_ALANLAR = [
  'paraBirimi', 'bazYil', 'saatlikKurus', 'asgariEkIsKurus', 'yuvarlamaKurus', 'yuvarlamaYonu', 'aciliyetBp',
  'yilCarpanlari', 'bakimKapsami', 'cevaplar', 'siteBantlari', 'bakimTarifesi', 'kdvOraniBp',
] as const satisfies readonly (keyof KalibrasyonGirdisi)[];

/** Eksik ya da geçersiz alan adları (sırası sabit); boş dizi: kalibrasyon tam. */
export function kalibrasyonEksikleri(taslak: unknown): string[] {
  const kayit: Record<string, unknown> = typeof taslak === 'object' && taslak !== null ? { ...taslak } : {};
  const eksik = new Set<string>(ZORUNLU_ALANLAR.filter((a) => kayit[a] === undefined));
  const sonuc = KalibrasyonGirdisiSemasi.safeParse(kayit);
  if (!sonuc.success) for (const s of sonuc.error.issues) eksik.add(String(s.path[0] ?? 'girdi'));
  const sirali: string[] = ZORUNLU_ALANLAR.filter((a) => eksik.has(a));
  return [...sirali, ...[...eksik].filter((a) => !sirali.includes(a))];
}

/** Karmaşıklık adımı oranları (bp): [basit→orta, orta→yüksek]; yalnız aynı kalemde iki cevaptan, medyanla. */
function adimOranlari(birimler: ReadonlyMap<string, number>): (number | null)[] {
  return [0, 1].map((i) => {
    const alt = KARMASIKLIK_SIRASI[i] as Karmasiklik;
    const ust = KARMASIKLIK_SIRASI[i + 1] as Karmasiklik;
    const ornekler = HUCRE_KALEMLERI.flatMap((kalem) => {
      const a = birimler.get(hucreAnahtari(kalem, alt));
      const b = birimler.get(hucreAnahtari(kalem, ust));
      // Sıfıra yuvarlanan ya da sığmayan oran türetilemez (ters zincirde sıfıra bölme olmasın).
      const oran = a !== undefined && b !== undefined ? carpBol(b, 10_000, a) : null;
      return oran !== null && oran > 0 ? [oran] : [];
    });
    return medyan(ornekler);
  });
}

/** Kaynak seviyeden hedef seviyeye oran zinciriyle taşır; zincirde eksik oran varsa null. */
function zincirle(birim: number, kaynak: number, hedef: number, oranlar: readonly (number | null)[]): number | null {
  let b = birim;
  for (let i = kaynak; i < hedef; i++) {
    const r = oranlar[i];
    const z = r == null ? null : carpBol(b, r, 10_000);
    if (z === null) return null;
    b = z;
  }
  for (let i = kaynak - 1; i >= hedef; i--) {
    const r = oranlar[i];
    const z = r == null ? null : carpBol(b, 10_000, r);
    if (z === null) return null;
    b = z;
  }
  return b > 0 ? b : null;
}

/** Kalibrasyondan katalog hücreleri (senaryo → oran → yok). */
export function hucreleriTuret(g: KalibrasyonGirdisi): KatalogHucresi[] {
  const ornekler = new Map<string, number[]>();
  for (const s of REFERANS_SENARYOLAR) {
    const cevap = g.cevaplar[s.kod];
    if (cevap == null) continue;
    const a = hucreAnahtari(s.kalem, s.karmasiklik);
    ornekler.set(a, [...(ornekler.get(a) ?? []), bolYuvarla(cevap, s.adet)]);
  }
  const birimler = new Map<string, number>();
  for (const [a, d] of ornekler) {
    const m = medyan(d);
    if (m !== null && m > 0) birimler.set(a, m);
  }
  const oranlar = adimOranlari(birimler);
  return HUCRE_KALEMLERI.flatMap((kalem) => KARMASIKLIK_SIRASI.map((karmasiklik, hedef): KatalogHucresi => {
    const dogrudan = birimler.get(hucreAnahtari(kalem, karmasiklik));
    let birim: number | null = dogrudan ?? null;
    let kaynak: KatalogHucresi['kaynak'] = dogrudan === undefined ? 'yok' : 'senaryo';
    if (birim === null) {
      // En yakın cevaplı seviye önce; eşitlikte düşük karmaşıklık.
      const adaylar = KARMASIKLIK_SIRASI.map((k, i) => ({ i, b: birimler.get(hucreAnahtari(kalem, k)) }))
        .filter((x): x is { i: number; b: number } => x.b !== undefined)
        .sort((x, y) => Math.abs(x.i - hedef) - Math.abs(y.i - hedef) || x.i - y.i);
      for (const a of adaylar) {
        const z = zincirle(a.b, a.i, hedef, oranlar);
        if (z !== null) {
          birim = z;
          kaynak = 'oran';
          break;
        }
      }
    }
    return { kalem, karmasiklik, birimKurus: birim, kaynak, eforBandi: birim === null ? null : hucreBandi(birim, g.saatlikKurus) };
  }));
}

/** Kalibrasyon taslağından katalog önerisi; eksik varsa yalnız eksikler döner. */
export function katalogOner(taslak: unknown, surum = 1): KatalogOneriSonucu {
  const eksikler = kalibrasyonEksikleri(taslak);
  const g = KalibrasyonGirdisiSemasi.safeParse(taslak);
  if (eksikler.length > 0 || !g.success) return { tur: 'eksik', eksikler: eksikler.length > 0 ? eksikler : ['girdi'] };
  const katalog: Katalog = { surum, ...g.data, hucreler: hucreleriTuret(g.data) };
  return { tur: 'oneri', katalog, senaryoKontrol: senaryoKontrolu(katalog, g.data) };
}

/** Her senaryo için cevap ile önerilen katalogun (emsalsiz) hesapladığı bedel. */
export function senaryoKontrolu(katalog: Katalog, g: Pick<KalibrasyonGirdisi, 'cevaplar'>): SenaryoKontrolSatiri[] {
  return REFERANS_SENARYOLAR.map((s) => {
    const cevapKurus = g.cevaplar[s.kod] ?? null;
    try {
      const r = fiyatHesapla({ kalemler: [{ kalem: s.kalem, adet: s.adet, karmasiklik: s.karmasiklik }], acil: false }, katalog, []);
      return { kod: s.kod, cevapKurus, hesapKurus: r.tur === 'fiyat' ? r.onerilenKurus : null };
    } catch (hata) {
      // Güvenli tamsayıyı aşan hesap kontrol satırını boş bırakır; öneri yine üretilir.
      if (hata instanceof RangeError) return { kod: s.kod, cevapKurus, hesapKurus: null };
      throw hata;
    }
  });
}
