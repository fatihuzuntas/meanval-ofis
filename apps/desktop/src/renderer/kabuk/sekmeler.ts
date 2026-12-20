// Panel sekmeleri beş grupta: üstte grup şeridi, altında seçili grubun sekmeleri.
import type { IkonAdi } from '../tasarim/Ikon.js';

export type SekmeId = 'canli' | 'gorevler' | 'yetenek' | 'is-kabul' | 'finans' | 'vadeler' | 'musteriler' | 'kisisel' | 'esleme' | 'teslim' | 'projeler'
  | 'onay-kutusu' | 'su-an' | 'ortamlar' | 'hesaplar' | 'rutinler' | 'baglantilar';
export type GrupId = 'is' | 'projeler' | 'para' | 'kisisel' | 'sistem';

export interface SekmeBilgisi { readonly id: SekmeId; readonly ad: string }
export interface GrupBilgisi { readonly id: GrupId; readonly ad: string; readonly ikon: IkonAdi; readonly sekmeler: readonly SekmeBilgisi[] }

export const GRUPLAR: readonly GrupBilgisi[] = [
  { id: 'is', ad: 'İş', ikon: 'mesaj', sekmeler: [
    { id: 'is-kabul', ad: 'İş Kabul' }, { id: 'gorevler', ad: 'Görevler' }, { id: 'canli', ad: 'Canlı akış' }, { id: 'teslim', ad: 'Teslim' },
  ] },
  { id: 'projeler', ad: 'Projeler', ikon: 'kutu', sekmeler: [
    { id: 'projeler', ad: 'Projeler' }, { id: 'esleme', ad: 'Kurum eşleme' }, { id: 'su-an', ad: 'Şu An' },
  ] },
  { id: 'para', ad: 'Para', ikon: 'cuzdan', sekmeler: [{ id: 'finans', ad: 'Finans' }, { id: 'vadeler', ad: 'Vadeler' }, { id: 'musteriler', ad: 'Müşteriler' }, { id: 'onay-kutusu', ad: 'Onay kutusu' }] },
  { id: 'kisisel', ad: 'Kişisel', ikon: 'kisi', sekmeler: [{ id: 'kisisel', ad: 'Kişisel' }] },
  { id: 'sistem', ad: 'Sistem', ikon: 'sunucu', sekmeler: [
    { id: 'ortamlar', ad: 'Ortamlar' }, { id: 'hesaplar', ad: 'Hesaplar' }, { id: 'baglantilar', ad: 'Bağlantılar' },
    { id: 'rutinler', ad: 'Rutinler' }, { id: 'yetenek', ad: 'Kim ne yapabilir' },
  ] },
];

export const TUM_SEKMELER: readonly SekmeBilgisi[] = GRUPLAR.flatMap((g) => g.sekmeler);

export function grupBul(sekme: SekmeId): GrupBilgisi {
  return GRUPLAR.find((g) => g.sekmeler.some((s) => s.id === sekme)) ?? (GRUPLAR[0] as GrupBilgisi);
}

/** Sekme başına bekleyen sayaç (0 ise rozet yok). */
export type SekmeSayaclari = Readonly<Partial<Record<SekmeId, number>>>;

export function sekmeSayisi(sayaclar: SekmeSayaclari, id: SekmeId): number {
  return sayaclar[id] ?? 0;
}

/** Grup rozeti: gruptaki sekme sayaçlarının toplamı. */
export function grupSayisi(g: GrupBilgisi, sayaclar: SekmeSayaclari): number {
  return g.sekmeler.reduce((t, s) => t + sekmeSayisi(sayaclar, s.id), 0);
}

/** Ok/Home/End tuşuyla sıradaki indeks; ilgisiz tuşta null. Başta ve sonda döner. */
export function sonrakiIndeks(tus: string, i: number, adet: number): number | null {
  if (adet <= 0) return null;
  if (tus === 'ArrowRight') return (i + 1) % adet;
  if (tus === 'ArrowLeft') return (i - 1 + adet) % adet;
  if (tus === 'Home') return 0;
  if (tus === 'End') return adet - 1;
  return null;
}
