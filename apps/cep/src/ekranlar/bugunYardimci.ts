// Bugün ekranının saf tarih/gösterim yardımcıları (İstanbul günü, vade metni, etkinlik rozeti).
import type { BugunPaketi } from '../cekirdek/durum.js';

export type Yapilacak = BugunPaketi['yapilacaklar'][number];
export type Etkinlik = BugunPaketi['takvim'][number];
export type Grup = 'Gecikti' | 'Bugün' | 'Yaklaşan' | 'Tarihsiz';
export type Sinif = 'is' | 'ozel' | 'finans' | 'saglik';

/** İş sınıfı her zaman; diğer sınıflar yalnız hassas metin görünürken açık yazılır. */
export function metin(sinif: Sinif, hassas: boolean, deger: string | undefined, gizli: string): string {
  if (deger === undefined || deger === '') return gizli;
  return sinif === 'is' || hassas ? deger : gizli;
}

export const GUN_BICIMI = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
// Vade metni de gruplamayla aynı dilimde (İstanbul) yazılır.
const VADE_SAATI = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
const VADE_TARIHI = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const VADE_GUNU = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short' });
const PAKET_TARIHI = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long' });

export function grubu(y: Yapilacak, gun: string): Grup {
  if (y.vade === null) return 'Tarihsiz';
  const g = GUN_BICIMI.format(y.vade);
  return g < gun ? 'Gecikti' : g === gun ? 'Bugün' : 'Yaklaşan';
}

/** Bayat pakette (Mac uykudayken gün dönmüşse) telefonun İstanbul günü esas alınır. */
export function bugunGunu(paketGunu: string, simdi: number): string {
  const telefon = GUN_BICIMI.format(simdi);
  return telefon > paketGunu ? telefon : paketGunu;
}

/** `YYYY-AA-GG` paket gününü İstanbul diliminde "15 Ocak" biçiminde yazar. */
export function gunMetni(gun: string): string {
  const t = Date.parse(`${gun}T12:00:00+03:00`);
  // Taşan gün (2026-02-31) Date.parse'ta sonraki aya kayar; gidiş-dönüş tutmuyorsa ham metin yazılır.
  return Number.isNaN(t) || GUN_BICIMI.format(t) !== gun ? gun : PAKET_TARIHI.format(t);
}

/** Yalnız paket günü telefonun günüyse: sürenler 'Şu an', gelecekteki en erken tek etkinlik 'Sıradaki'. */
export function etkinlikDurumlari(b: BugunPaketi, simdi: number): ReadonlyMap<string, 'Şu an' | 'Sıradaki'> {
  const sonuc = new Map<string, 'Şu an' | 'Sıradaki'>();
  if (GUN_BICIMI.format(simdi) !== b.gun) return sonuc;
  let sirada: Etkinlik | undefined;
  for (const t of b.takvim) {
    if (t.tumGun) continue;
    if (t.baslangic <= simdi && simdi < t.bitis) sonuc.set(t.id, 'Şu an');
    else if (t.baslangic > simdi && (sirada === undefined || t.baslangic < sirada.baslangic)) sirada = t;
  }
  if (sirada !== undefined) sonuc.set(sirada.id, 'Sıradaki');
  return sonuc;
}

/** Gün bazlı vade (`vadeSaatli === false`) yapay saat göstermez; alanı taşımayan eski paket eski biçimi korur. */
export function vadeMetni(y: Yapilacak, grup: Grup): string {
  if (y.vade === null) return '';
  if (y.vadeSaatli === false) return `Vade ${grup === 'Bugün' ? 'bugün' : VADE_GUNU.format(y.vade)} · `;
  return `Vade ${(grup === 'Bugün' ? VADE_SAATI : VADE_TARIHI).format(y.vade)} · `;
}

/** Yalnız taze paket (paket günü telefonun günü), gerçek saatli vade ve saate ulaşılmışsa. */
export function saatiGectiMi(y: Yapilacak, paketGunu: string, simdi: number): boolean {
  if (y.vade === null || y.vadeSaatli !== true) return false;
  if (GUN_BICIMI.format(simdi) !== paketGunu || GUN_BICIMI.format(y.vade) !== paketGunu) return false;
  return simdi >= y.vade;
}
