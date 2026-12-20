// Takvim görünümünün saf yardımcıları: gün gruplama (İstanbul), kaynak rozeti, izin durumu metinleri,
// Bugün özeti (sıradaki etkinlik, tüm-gün kayıtları, bugün vadeli görevler).
import type { TakvimKaynakDurumu, TakvimListeSonucu, TakvimRozeti } from '@ofis/contracts';

type Olay = TakvimListeSonucu['olaylar'][number];
type Gorev = TakvimListeSonucu['gorevler'][number];

const gunBicimi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
const saatBicimi = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });

/** Epoch ms → İstanbul günü (YYYY-MM-DD). */
export const istanbulGunu = (ms: number): string => gunBicimi.format(new Date(ms));

export const ROZET_METINLERI: Readonly<Record<TakvimRozeti, string>> = {
  mac: 'Mac Takvim',
  google: 'Google',
  google_yedek: 'kaynak: Google (Mac Takvim erişimi yok)',
};

export const IZIN_METINLERI: Readonly<Partial<Record<TakvimKaynakDurumu, string>>> = {
  izin_yok: 'İzin gerekli: Sistem Ayarları > Gizlilik > Takvimler',
  izin_sorulmadi: 'İzin henüz istenmedi',
  izin_kisitli: 'İzin kısıtlı: tam erişim gerekli',
  yeniden_baglan: 'Yeniden bağlan',
  hata: 'Okunamadı',
};

// Kapalı modül notları insan dilinde; ham yapılandırma anahtarı ekranda görünmez (canlı 4 bulgu 8).
export const TAKVIM_KAPALI_METNI = "Takvim kapalı. Açmak için: ofis.yaml'da Kişisel > Takvim > etkin.";
export const NOTLAR_KAPALI_METNI = "Notlar kapalı. Açmak için: ofis.yaml'da Kişisel > Notlar > etkin.";
export const FINANS_KAPALI_METNI = "Kişisel finans kapalı. Açmak için: ofis.yaml'da Kişisel > Finans > etkin.";
export const ILAC_KAPALI_METNI = "İlaç hatırlatması kapalı. Açmak için: ofis.yaml'da Kişisel > İlaç > etkin.";
/** Modül açık, kasa kilitli: neden ve çözüm (modülü açma önerisi yanlış olurdu). */
export const KASA_KILITLI_METNI =
  "Kişisel kasa kilitli: şifreleme anahtarı Anahtar Zinciri'nden okunamadı. Çözüm: Anahtar Zinciri erişimine izin verip uygulamayı yeniden başlat.";
export const KASA_KILITLI = 'kasa_kilitli';
export const GOOGLE_ISTEMCI_YOK_METNI = "Google istemci kimliği ayarlı değil. Bağlantılar bölümünden istemci bilgilerini kaydedin.";

export function izinGerekliMi(d: TakvimKaynakDurumu | undefined): boolean {
  return d === 'izin_yok' || d === 'izin_sorulmadi' || d === 'izin_kisitli';
}

/** Tüm-gün kaydı İstanbul günüyle (gece yarısında önceki güne düşmez); diğerleri başlangıç anıyla. */
export function olayGunu(o: Olay): string {
  return o.tumGun && o.baslangicGun !== null ? o.baslangicGun : istanbulGunu(o.baslangic);
}

export function olaySaati(o: Olay): string {
  return o.tumGun ? 'Tüm gün' : `${saatBicimi.format(new Date(o.baslangic))}–${saatBicimi.format(new Date(o.bitis))}`;
}

export function gunlereAyir(olaylar: readonly Olay[]): { gun: string; olaylar: Olay[] }[] {
  const harita = new Map<string, Olay[]>();
  for (const o of olaylar) harita.set(olayGunu(o), [...(harita.get(olayGunu(o)) ?? []), o]);
  return [...harita].sort(([a], [b]) => a.localeCompare(b)).map(([gun, liste]) => ({ gun, olaylar: liste }));
}

/** İki saatli etkinlik (pozitif süre) örtüşüyor mu: a.baslangic < b.bitis ve b.baslangic < a.bitis. */
function ortusurMu(a: Olay, b: Olay): boolean {
  return a.baslangic < b.bitis && b.baslangic < a.bitis;
}

/** Çakışan etkinlik nesneleri. Kimlik nesne referansıdır: aynı kaynakta aynı anda iki randevu ayrı sayılır.
 *  Tüm-gün ve sıfır/negatif süreli kayıtlar dışarıda; uç uca (a.bitis == b.baslangic) çakışma değildir. */
export function cakisanOlaylar(olaylar: readonly Olay[]): Set<Olay> {
  const adaylar = olaylar.filter((o) => !o.tumGun && o.bitis > o.baslangic).sort((a, b) => a.baslangic - b.baslangic);
  const sonuc = new Set<Olay>();
  for (let i = 0; i < adaylar.length; i++) {
    const a = adaylar[i]!;
    for (let j = i + 1; j < adaylar.length; j++) {
      const b = adaylar[j]!;
      if (b.baslangic >= a.bitis) break; // sıralı: sonrakiler de a'dan sonra başlar
      if (ortusurMu(a, b)) { sonuc.add(a); sonuc.add(b); }
    }
  }
  return sonuc;
}

export interface BugunTakvimOzeti {
  /** İstanbul günü (YYYY-MM-DD). */
  readonly gun: string;
  /** Bitmemiş ilk saatli etkinlik (sürüyor olabilir); yoksa null. */
  readonly siradaki: Olay | null;
  readonly suruyor: boolean;
  /** Sıradaki/şimdiki etkinlik başka bir etkinlikle çakışıyor mu. */
  readonly siradakiCakisiyor: boolean;
  /** Bugün bitmemiş saatli etkinlik sayısı (sıradaki dahil). */
  readonly kalan: number;
  /** Bugünü kapsayan tüm-gün kayıtları (bitiş günü dışlayıcı). */
  readonly tumGun: Olay[];
  /** Vadesi bugün ya da geçmiş görevler (Anımsatıcılar / Google Görevler). */
  readonly gorevler: Gorev[];
}

function tumGunBugundeMi(o: Olay, gun: string): boolean {
  const bas = o.baslangicGun ?? istanbulGunu(o.baslangic);
  const bit = o.bitisGun;
  return bit === null ? bas === gun : bas <= gun && gun < bit;
}

export function gorevGunu(g: Gorev): string | null {
  return g.vadeGun ?? (g.vadeAni === null ? null : istanbulGunu(g.vadeAni));
}

/** Görev kaynağı rozeti: Mac rozeti görevde Apple Anımsatıcılar, Google Google Görevler demektir. */
export const GOREV_ROZET_METINLERI: Readonly<Record<TakvimRozeti, string>> = {
  mac: 'Apple Anımsatıcılar',
  google: 'Google Görevler',
  google_yedek: 'Google Görevler (yedek)',
};

/** YYYY-MM-DD gününe n gün ekler (takvim aritmetiği, saat dilimi bağımsız). */
export function gunEkle(gun: string, n: number): string {
  const [y, a, d] = gun.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, a - 1, d + n)).toISOString().slice(0, 10);
}

/** Bugünden +6. günün sonuna kadar vadeli görevler, gün sırasıyla; dün, +7 ve tarihsizler dışarıda. */
export function haftaGorevleri(gorevler: readonly Gorev[], simdi: number): { gun: string; gorevler: Gorev[] }[] {
  const bas = istanbulGunu(simdi);
  const son = gunEkle(bas, 6);
  const harita = new Map<string, Gorev[]>();
  for (const g of gorevler) {
    const v = gorevGunu(g);
    if (v !== null && v >= bas && v <= son) harita.set(v, [...(harita.get(v) ?? []), g]);
  }
  return [...harita].sort(([a], [b]) => a.localeCompare(b)).map(([gun, liste]) => ({ gun, gorevler: liste }));
}

/** Önbellekteki takvimden yalnız bugünü süzer; yeni okuma ya da izin isteği yapmaz. */
export function bugunTakvimOzeti(olaylar: readonly Olay[], gorevler: readonly Gorev[], simdi: number): BugunTakvimOzeti {
  const gun = istanbulGunu(simdi);
  const saatli = olaylar
    .filter((o) => !o.tumGun && o.bitis > simdi && istanbulGunu(o.baslangic) <= gun)
    .sort((a, b) => a.baslangic - b.baslangic);
  const siradaki = saatli[0] ?? null;
  return {
    gun,
    siradaki,
    suruyor: siradaki !== null && siradaki.baslangic <= simdi,
    // Bitmiş etkinlik çakışma sayılmaz; yarının erken etkinlikleri (gece yarısını aşan) sayılır.
    siradakiCakisiyor: siradaki !== null && cakisanOlaylar(olaylar.filter((o) => o.bitis > simdi)).has(siradaki),
    kalan: saatli.length,
    tumGun: olaylar.filter((o) => o.tumGun && tumGunBugundeMi(o, gun)),
    gorevler: gorevler.filter((g) => { const v = gorevGunu(g); return v !== null && v <= gun; }),
  };
}

// --- Google Tasks yazımı (saf mantık; RPC çağrıları useGorevYazim.ts'te) ---
export type TakvimKaynagi = TakvimListeSonucu['kaynaklar'][number];
export type TakvimGorevi = Gorev;

export const MAC_SALT_OKUNUR_IPUCU = 'Mac Anımsatıcılar salt okunur';
export const GOREV_YAZMA_IZNI = 'google_yazma_izni';

/** Görev yazılabilen kaynaklar: yalnız Google + görev (Mac Anımsatıcılar salt okunur). */
export function yazilabilirKaynaklar(kaynaklar: readonly TakvimKaynagi[]): TakvimKaynagi[] {
  // Bağlantısı kopuk ya da yazma izni olmayan kaynak dışarıda (alan yoksa eski host: yazılabilir sayılır).
  return kaynaklar.filter((k) => k.tur === 'google' && k.icerik === 'gorev' && k.yazilabilir !== false);
}

/** Görev yazılabilir mi: Mac rozetli değil ve kaynağı yazılabilir Google görev kaynağı. */
export function gorevYazilabilirMi(g: Gorev, kaynaklar: readonly TakvimKaynagi[]): boolean {
  return g.rozet !== 'mac' && yazilabilirKaynaklar(kaynaklar).some((k) => k.id === g.kaynakId);
}

/** Açık görevler önce, tamamlananlar sonda; grup içinde vade günü (tarihsiz en sonda), sonra özgün sıra. */
export function gorevleriSirala<T extends Gorev>(gorevler: readonly T[]): T[] {
  return gorevler.map((g, i) => ({ g, i })).sort((a, b) => {
    if (a.g.tamamlandi !== b.g.tamamlandi) return a.g.tamamlandi ? 1 : -1;
    const va = gorevGunu(a.g) ?? '9999-99-99';
    const vb = gorevGunu(b.g) ?? '9999-99-99';
    return va === vb ? a.i - b.i : va.localeCompare(vb);
  }).map((x) => x.g);
}

export const gorevAnahtari = (g: { kaynakId: string; gorevId: string }): string => `${g.kaynakId}\u0000${g.gorevId}`;

/** İyimser güncelleme: bekleyen tamamlama değerlerini listeye uygular (girdiyi değiştirmez). */
export function iyimserUygula(veri: TakvimListeSonucu, bekleyen: ReadonlyMap<string, boolean>): TakvimListeSonucu {
  if (bekleyen.size === 0) return veri;
  return { ...veri, gorevler: veri.gorevler.map((g) => {
    const t = bekleyen.get(gorevAnahtari(g));
    return t === undefined ? g : { ...g, tamamlandi: t };
  }) };
}

/** Düzenleme formu → güncelleme parametreleri; yalnız değişen alanlar. Boş başlık geçersiz (null). */
export function gorevDegisimi(
  g: Gorev, girdi: { baslik: string; not: string; vadeGun: string },
): { baslik?: string; not?: string | null; vadeGun?: string | null } | null {
  const baslik = girdi.baslik.trim();
  if (baslik === '') return null;
  const sonuc: { baslik?: string; not?: string | null; vadeGun?: string | null } = {};
  if (baslik !== g.baslik.deger) sonuc.baslik = baslik;
  const eskiNot = g.not?.deger ?? '';
  if (girdi.not !== eskiNot) sonuc.not = girdi.not === '' ? null : girdi.not;
  const eskiGun = gorevGunu(g) ?? '';
  if (girdi.vadeGun !== eskiGun) sonuc.vadeGun = girdi.vadeGun === '' ? null : girdi.vadeGun;
  return sonuc;
}
