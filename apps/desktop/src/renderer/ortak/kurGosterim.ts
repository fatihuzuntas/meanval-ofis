// Kur ve TL tahsilat gösterimi (saf): kur 10^4 ölçekli tamsayıdır; kayan noktayla hesap yapılmaz, yalnız biçimlenir.
import { KUR_E4_ALT, KUR_E4_UST, tlKarsiligi, type KurBilgisi, type OdemeTahsilati } from '@ofis/contracts';
import { paraMetni } from './bicim.js';

const SEMBOL: Readonly<Record<string, string>> = { USD: '$', EUR: '€', TRY: 'TL' };
const gunBicimi = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const kurBicimleri = [2, 4].map((n) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: n, maximumFractionDigits: n }));
const tamBicim = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const kesirliBicim = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Kuru gösterir: kısa "50,63", tam "50,6286". */
export function kurMetni(kurE4: number, kisa = false): string {
  return (kurBicimleri[kisa ? 0 : 1] as Intl.NumberFormat).format(kurE4 / 10_000);
}

/** "2026-11-24" → "24 Kas". */
export function kurGunuMetni(gun: string): string {
  const t = new Date(`${gun}T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? gun : gunBicimi.format(t);
}

export function kurKaynakMetni(kaynak: 'tcmb' | 'elle', gun: string): string {
  return kaynak === 'tcmb' ? `TCMB ${kurGunuMetni(gun)}` : `elle girildi ${kurGunuMetni(gun)}`;
}

/** Kuruş tamsayısını "100 $" / "5.063 TL" / "100,50 €" olarak yazar; kuruş yoksa kesir gösterilmez. */
export function dovizMetni(kurus: number, para: string): string {
  const n = kurus % 100 === 0 ? tamBicim.format(kurus / 100) : kesirliBicim.format(kurus / 100);
  return `${n} ${SEMBOL[para] ?? para}`;
}

/** "kur 50,6286 · TCMB 24 Kas". */
export function kurDayanagiMetni(kur: KurBilgisi): string {
  return `kur ${kurMetni(kur.kurE4)} · ${kurKaynakMetni(kur.kaynak, kur.bultenGunu)}`;
}

/** Karttaki kur eki: "≈ 5.063 TL · kur 50,6286 · TCMB 24 Kas". Tam TL'ye yuvarlanır (yalnız gösterim). */
export function kurEkiMetni(kurus: number, kur: KurBilgisi): string {
  const tl = Math.round(tlKarsiligi(kurus, kur.kurE4) / 100) * 100;
  return `≈ ${dovizMetni(tl, 'TRY')} · ${kurDayanagiMetni(kur)}`;
}

/** Kartta "$100,00 ≈ 5.063 TL · kur …"; birim TRY ya da kur yoksa yalnız tutar. */
export function kurluTutarMetni(kurus: number, para: string, kur: KurBilgisi | undefined): string {
  return kur === undefined || para === 'TRY' ? paraMetni(kurus, para) : `${paraMetni(kurus, para)} ${kurEkiMetni(kurus, kur)}`;
}

/** "100 $ · 5.063 TL alındı · kur 50,63 (TCMB 24 Kas)"; müşteri detayının ödenmiş döviz satırı (`tahsilat`, kesit v6). */
export function tahsilatMetni(tutar: { kurus: number; paraBirimi: string }, t: OdemeTahsilati): string {
  return `${dovizMetni(tutar.kurus, tutar.paraBirimi)} · ${dovizMetni(t.tutarKurus, t.paraBirimi)} alındı · kur ${kurMetni(t.kurE4, true)} (${kurKaynakMetni(t.kaynak, t.kurGunu)})`;
}

/** Elle kur girdisi ("50,63", "50.6286") → 10^4 ölçekli tamsayı; sınır dışı ve geçersiz null. Boş girdi de null. */
export function kurE4Cevir(girdi: string): number | null {
  const t = girdi.trim().replace(',', '.');
  if (!/^\d{1,5}(\.\d{1,4})?$/.test(t)) return null;
  const [tam = '0', kesir = ''] = t.split('.');
  const e4 = Number(tam) * 10_000 + Number(kesir.padEnd(4, '0'));
  return e4 >= KUR_E4_ALT && e4 <= KUR_E4_UST ? e4 : null;
}

/** Ödeme günü bugünse Europe/Istanbul takvim günü; karşılaştırma için. */
export function bugunGunu(simdi: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(simdi);
}
