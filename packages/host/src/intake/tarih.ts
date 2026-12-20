// Europe/Istanbul takvim günü işlemleri. Tarih-only değerler UTC'ye çevrilmez; "bugün" İstanbul gününe göre.
// (toISOString() UTC günü verir: 22:30Z İstanbul'da ertesi gündür; bu yüzden Intl ile hesaplanır.)

export const SAAT_DILIMI = 'Europe/Istanbul';
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

const bicimleyici = new Intl.DateTimeFormat('en-CA', {
  timeZone: SAAT_DILIMI, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Verilen an için İstanbul takvim günü (YYYY-MM-DD). */
export function istanbulGunu(ms: number): string {
  return bicimleyici.format(new Date(ms));
}

function parcala(iso: string): { y: number; m: number; d: number } | undefined {
  const e = ISO.exec(iso);
  if (!e) return undefined;
  const y = Number(e[1]), m = Number(e[2]), d = Number(e[3]);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? { y, m, d } : undefined;
}

export function gecerliTarih(iso: string): boolean {
  return parcala(iso) !== undefined;
}

export function isoYap(y: number, m: number, d: number): string | undefined {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return t.toISOString().slice(0, 10);
}

export function gunEkle(iso: string, gun: number): string {
  const p = parcala(iso);
  if (!p) throw new RangeError('Geçersiz tarih');
  return new Date(Date.UTC(p.y, p.m - 1, p.d + gun)).toISOString().slice(0, 10);
}

/** 0 = pazar … 6 = cumartesi. */
export function haftaGunu(iso: string): number {
  const p = parcala(iso);
  if (!p) throw new RangeError('Geçersiz tarih');
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

const GUN_ADLARI = ['pazar', 'pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi'] as const;
export function gunAdi(iso: string): string {
  return GUN_ADLARI[haftaGunu(iso)] ?? '';
}

const AYLAR = [
  'ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık',
] as const;

function sade(metin: string): string {
  return metin.normalize('NFC').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
}

function gunIndeksi(ad: string): number | undefined {
  const i = GUN_ADLARI.findIndex((g) => g === ad);
  return i < 0 ? undefined : i;
}

const GUN_DESENI = GUN_ADLARI.toSorted((a, b) => b.length - a.length).join('|');
const SINIR = String.raw`(?![\p{L}\p{N}])`;

/**
 * Göreli ifadeyi İstanbul'daki "bugün"e göre mutlak tarihe çevirir. Bilinmeyen ifade → undefined.
 * "önümüzdeki/gelecek X" = bugünden sonraki ilk X (bugün X ise +7); "haftaya X" = gelecek ISO haftasının X günü.
 */
export function goreceTarih(metin: string, simdiMs: number): string | undefined {
  const m = sade(metin);
  const bugun = istanbulGunu(simdiMs);
  if (new RegExp(`^bugün${SINIR}`, 'u').test(m)) return bugun;
  if (new RegExp(`^yarın${SINIR}`, 'u').test(m)) return gunEkle(bugun, 1);
  if (new RegExp(`^(?:öbür|obur) gün${SINIR}`, 'u').test(m)) return gunEkle(bugun, 2);
  const sonra = new RegExp(`^(\\d{1,3}) (gün|hafta) sonra${SINIR}`, 'u').exec(m);
  if (sonra) return gunEkle(bugun, Number(sonra[1]) * (sonra[2] === 'hafta' ? 7 : 1));
  const onumuzde = new RegExp(`^(?:önümüzdeki|gelecek) (${GUN_DESENI})${SINIR}`, 'u').exec(m);
  if (onumuzde) {
    const hedef = gunIndeksi(onumuzde[1] ?? '');
    if (hedef === undefined) return undefined;
    const fark = ((hedef - haftaGunu(bugun) + 6) % 7) + 1; // 1..7, bugün hariç
    return gunEkle(bugun, fark);
  }
  const haftaya = new RegExp(`^haftaya (${GUN_DESENI})${SINIR}`, 'u').exec(m);
  if (haftaya) {
    const hedef = gunIndeksi(haftaya[1] ?? '');
    if (hedef === undefined) return undefined;
    const pazartesiyeUzaklik = (haftaGunu(bugun) + 6) % 7; // pazartesi = 0
    const gelecekPazartesi = gunEkle(bugun, 7 - pazartesiyeUzaklik);
    return gunEkle(gelecekPazartesi, (hedef + 6) % 7);
  }
  return undefined;
}

/** Bir metinde geçen tüm tarih ifadelerini (ISO, g.a.yyyy, "15 aralık [2026]", göreli) mutlak tarihe çevirir. */
export function metinTarihleri(metin: string, simdiMs: number): Set<string> {
  const m = sade(metin);
  const bulunan = new Set<string>();
  const yil = Number(istanbulGunu(simdiMs).slice(0, 4));
  const bugun = istanbulGunu(simdiMs);

  for (const e of m.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) {
    const t = isoYap(Number(e[1]), Number(e[2]), Number(e[3]));
    if (t) bulunan.add(t);
  }
  for (const e of m.matchAll(/(?<!\d)(\d{1,2})[./](\d{1,2})[./](\d{4})(?!\d)/g)) {
    const t = isoYap(Number(e[3]), Number(e[2]), Number(e[1]));
    if (t) bulunan.add(t);
  }
  const aylar = AYLAR.join('|');
  for (const e of m.matchAll(new RegExp(`(?<!\\d)(\\d{1,2}) (${aylar})(?: (\\d{4}))?${SINIR}`, 'gu'))) {
    const ay = AYLAR.indexOf(e[2] as (typeof AYLAR)[number]) + 1;
    if (e[3] !== undefined) {
      const t = isoYap(Number(e[3]), ay, Number(e[1]));
      if (t) bulunan.add(t);
    } else {
      // Yılsız tarih: bu yıl; geçmişte kalıyorsa gelecek yıl.
      const bu = isoYap(yil, ay, Number(e[1]));
      const sonraki = isoYap(yil + 1, ay, Number(e[1]));
      if (bu !== undefined && bu >= bugun) bulunan.add(bu);
      else if (sonraki) bulunan.add(sonraki);
      if (bu) bulunan.add(bu);
    }
  }
  const gorece = new RegExp(
    `(?:bugün|yarın|(?:öbür|obur) gün|\\d{1,3} (?:gün|hafta) sonra|(?:önümüzdeki|gelecek|haftaya) (?:${GUN_DESENI}))${SINIR}`, 'gu',
  );
  for (const e of m.matchAll(gorece)) {
    const t = goreceTarih(e[0], simdiMs);
    if (t) bulunan.add(t);
  }
  return bulunan;
}

/** Tarih-only vade, İstanbul gün başlangıcına göre: vade < bugün ise geçmiştir. */
export function vadeGecmisMi(vade: string, simdiMs: number): boolean {
  return vade < istanbulGunu(simdiMs);
}
