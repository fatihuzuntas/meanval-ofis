// Gösterim biçimleri: para tr-TR, tarih Europe/Istanbul (plan §20.5).

const SAAT_DILIMI = 'Europe/Istanbul';
const paraBicimleri = new Map<string, Intl.NumberFormat>();

/** Kuruş tamsayısını `Intl.NumberFormat('tr-TR', {style:'currency'})` ile gösterir. */
export function paraMetni(kurus: number | null | undefined, paraBirimi: string): string {
  if (kurus === null || kurus === undefined) return 'Tutar yok';
  let bicim = paraBicimleri.get(paraBirimi);
  if (bicim === undefined) {
    bicim = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: paraBirimi });
    paraBicimleri.set(paraBirimi, bicim);
  }
  return bicim.format(kurus / 100);
}

const tarihBicimi = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: SAAT_DILIMI });
const zamanBicimi = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: SAAT_DILIMI });

/** `YYYY-MM-DD` takvim tarihi; gün kaymasın diye öğlen UTC'den biçimlenir. */
export function tarihMetni(iso: string | null | undefined): string {
  if (iso === null || iso === undefined) return 'Tarih yok';
  const t = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? iso : tarihBicimi.format(t);
}

/** Epoch ms → İstanbul saatiyle tarih + saat. */
export function zamanMetni(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return 'Hiç';
  return zamanBicimi.format(new Date(ms));
}

export function kalanGunMetni(kalan: number | null | undefined): string {
  if (kalan === null || kalan === undefined) return 'Tarih eksik';
  if (kalan === 0) return 'Bugün';
  if (kalan < 0) return `${-kalan} gün gecikti`;
  return `${kalan} gün kaldı`;
}

/** "12,50" gibi kullanıcı girdisini kuruşa çevirir; geçersizse null. "1.500" binlik ayırıcıdır (1500). */
export function kurusaCevir(girdi: string): number | null {
  const temiz = girdi.trim().replace(/\s/g, '');
  const binlik = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(temiz);
  if (!binlik && !/^\d{1,12}([.,]\d{1,2})?$/.test(temiz)) return null;
  const sayi = binlik || temiz.includes(',') ? temiz.replace(/\./g, '').replace(',', '.') : temiz;
  // Kayan nokta yok: tam ve kesir bölümü metinden tamsayı aritmetiğiyle kuruşa çevrilir.
  const [tam = '0', kesir = ''] = sayi.split('.');
  const kurus = BigInt(tam) * 100n + BigInt(kesir.padEnd(2, '0'));
  return kurus <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(kurus) : null;
}
