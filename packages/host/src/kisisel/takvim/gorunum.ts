// Kaynak önceliği (karar 5: Mac Takvim), panel listesi ve günlük özet bloğu. Saf; ağ ve AI yok.
import { cikisaIzinVarMi, GOREV_NOTU_SINIRI, type TakvimListeSonucu, type TakvimRozeti, type TakvimTelegramGorunumu } from '@ofis/contracts';
import { istanbulZamani } from '../../finans/tarih.js';
import { GUN_MS, istanbulGunBasi, type GorevKaydi, type KaynakKaydi, type OlayKaydi } from './tipler.js';

/** EventKit kaynağı bu süre içinde başarılı okunduysa sağlıklı sayılır (app kapalıyken okunmaz). */
export const SAGLIK_MS = 60 * 60_000;
/** Kullanılan kaynağın son başarısı bundan eskiyse panel "eski" der. */
export const ESKI_MS = 30 * 60_000;

export function kaynakSaglikliMi(k: KaynakKaydi, simdi: number): boolean {
  return k.durum === 'tamam' && k.sonBasari !== null && simdi - k.sonBasari <= SAGLIK_MS;
}

const grupAnahtari = (k: KaynakKaydi) => `${k.icerik}:${k.mantiksalId === null ? `#${k.id}` : k.mantiksalId}`;

/**
 * Mantıksal takvim başına öncelik: sağlıklı EventKit varsa yalnız o; yoksa eşlenmiş Google
 * (Mac kaynağı da varsa "google_yedek" rozeti); hiçbiri yoksa eski EventKit önbelleği.
 */
export function kaynakSec(kaynaklar: readonly KaynakKaydi[], simdi: number): Map<string, TakvimRozeti> {
  const gruplar = new Map<string, KaynakKaydi[]>();
  for (const k of kaynaklar) gruplar.set(grupAnahtari(k), [...(gruplar.get(grupAnahtari(k)) ?? []), k]);
  const secim = new Map<string, TakvimRozeti>();
  for (const grup of gruplar.values()) {
    const maclar = grup.filter(k => k.tur === 'eventkit');
    const googlelar = grup.filter(k => k.tur === 'google');
    const saglikli = maclar.filter(k => kaynakSaglikliMi(k, simdi));
    if (saglikli.length > 0) for (const k of saglikli) secim.set(k.id, 'mac');
    else if (googlelar.length > 0) for (const k of googlelar) secim.set(k.id, maclar.length > 0 ? 'google_yedek' : 'google');
    else for (const k of maclar) secim.set(k.id, 'mac');
  }
  return secim;
}

/** Google kaynağı çekilsin mi: eşlendiği mantıksal takvimde sağlıklı EventKit varsa çekilmez. */
export function googleCekilsinMi(k: KaynakKaydi, kaynaklar: readonly KaynakKaydi[], simdi: number): boolean {
  if (k.mantiksalId === null) return true;
  return !kaynaklar.some(m => m.tur === 'eventkit' && m.icerik === k.icerik && m.mantiksalId === k.mantiksalId &&
    kaynakSaglikliMi(m, simdi));
}

export type GorunurOlay = OlayKaydi & { rozet: TakvimRozeti };

/** Seçilen kaynakların olayları; olay düzeyi güvenlik ağı `ical_uid + original_start` (başlık/saate bakılmaz). */
export function gorunurOlaylar(olaylar: readonly OlayKaydi[], secim: ReadonlyMap<string, TakvimRozeti>): GorunurOlay[] {
  const gorulen = new Set<string>();
  const sonuc: GorunurOlay[] = [];
  const sirali = [...olaylar].sort((a, b) => Number(secim.get(a.kaynakId) !== 'mac') - Number(secim.get(b.kaynakId) !== 'mac'));
  for (const o of sirali) {
    const rozet = secim.get(o.kaynakId);
    if (rozet === undefined) continue;
    if (o.icalUid !== undefined) {
      const anahtar = JSON.stringify([o.icalUid, o.ozgunBaslangic]);
      if (gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
    }
    sonuc.push({ ...o, rozet });
  }
  return sonuc.sort((a, b) => a.baslangic - b.baslangic || Number(b.tumGun) - Number(a.tumGun));
}

export interface ListeGirdisi {
  kaynaklar: readonly KaynakKaydi[];
  olaylar: readonly OlayKaydi[];
  gorevler: readonly GorevKaydi[];
  simdi: number;
  sonYenileme: number | null;
  mac: TakvimListeSonucu['mac'];
  google: TakvimListeSonucu['google'];
}

export function listeSonucu(g: ListeGirdisi): TakvimListeSonucu {
  const secim = kaynakSec(g.kaynaklar, g.simdi);
  const kaynak = new Map(g.kaynaklar.map(k => [k.id, k]));
  const metin = (kaynakId: string, deger: string) => ({ sinif: kaynak.get(kaynakId)?.sinif ?? 'saglik', deger });
  const kullanilan = g.kaynaklar.filter(k => secim.has(k.id));
  const yazan = new Set(g.google.baglantilar.filter(b => b.durum === 'bagli' && b.yazma).map(b => b.id));
  // Bugünden önce tamamlanan (gece yarısını geçmiş önbellek) listelenmez.
  const bugun = istanbulGunBasi(istanbulZamani(g.simdi).gun);
  return {
    kaynaklar: g.kaynaklar.map(k => ({
      id: k.id, tur: k.tur, icerik: k.icerik, sinif: k.sinif, telegramGorunumu: k.telegramGorunumu,
      mantiksalId: k.mantiksalId, durum: k.durum, sonBasari: k.sonBasari, kullaniliyor: secim.has(k.id),
      ad: { sinif: k.sinif, deger: k.veri.hesap === '' ? k.veri.ad : `${k.veri.hesap} · ${k.veri.ad}` },
      ...(k.tur === 'google' && k.icerik === 'gorev' ? { yazilabilir: k.baglantiId !== null && yazan.has(k.baglantiId) } : {}),
    })),
    olaylar: gorunurOlaylar(g.olaylar, secim).map(o => ({
      kaynakId: o.kaynakId, baslangic: o.baslangic, bitis: o.bitis, tumGun: o.tumGun,
      baslangicGun: o.baslangicGun ?? null, bitisGun: o.bitisGun ?? null, rozet: o.rozet, baslik: metin(o.kaynakId, o.baslik),
    })),
    gorevler: g.gorevler.flatMap(t => {
      const rozet = secim.get(t.kaynakId);
      if (rozet === undefined || (t.tamamlandiAt !== undefined && t.tamamlandiAt < bugun)) return [];
      // Not şemadaki metin sınırına kırpılır; tam not Google'da kalır ve burada salt okunur işaretlenir.
      const kirpik = t.not !== undefined && t.not.length > GOREV_NOTU_SINIRI;
      return [{
        kaynakId: t.kaynakId, gorevId: t.extId.slice(0, 256), vadeGun: t.vadeGun, vadeAni: t.vadeAni, rozet,
        tamamlandi: t.tamamlandiAt !== undefined, baslik: metin(t.kaynakId, t.baslik),
        not: t.not === undefined ? null : metin(t.kaynakId, t.not.slice(0, GOREV_NOTU_SINIRI)),
        ...(kirpik ? { notKirpildi: true } : {}),
      }];
    }),
    eski: kullanilan.some(k => k.durum !== 'tamam' || k.sonBasari === null || g.simdi - k.sonBasari > ESKI_MS),
    sonYenileme: g.sonYenileme,
    mac: g.mac,
    google: g.google,
  };
}

/**
 * Kayıt modu takvim görünümü (D9 gorunum.ts:85): sınıf yalnız başlığa değil satırın tamamına uygulanır.
 * `is` dışı kaynağın kendisi, olayları ve görevleri (başlangıç, bitiş, vade, kaynak kimliği) hiç dönmez.
 */
export function takvimKayitGorunumu(s: TakvimListeSonucu): TakvimListeSonucu {
  const gorunur = new Set(s.kaynaklar.filter(k => cikisaIzinVarMi(k.sinif, 'kayitModuPanel')).map(k => k.id));
  return {
    ...s,
    kaynaklar: s.kaynaklar.filter(k => gorunur.has(k.id)),
    olaylar: s.olaylar.filter(o => gorunur.has(o.kaynakId) && cikisaIzinVarMi(o.baslik.sinif, 'kayitModuPanel')),
    gorevler: s.gorevler.filter(g => gorunur.has(g.kaynakId) && cikisaIzinVarMi(g.baslik.sinif, 'kayitModuPanel')),
  };
}

const iki = (n: number) => String(n).padStart(2, '0');
function saat(ms: number): string {
  const z = istanbulZamani(ms);
  return `${iki(z.saat)}:${iki(z.dakika)}`;
}

/** Başlık yalnız açıkça `baslik` seçilmiş `ozel` kaynakta; tek satır, kısaltılmış. */
function baslikSatiri(baslik: string): string {
  const tek = baslik.replace(/\s+/g, ' ').trim();
  return tek.length > 80 ? `${tek.slice(0, 79)}…` : tek;
}

export interface OzetGirdisi {
  kaynaklar: readonly KaynakKaydi[];
  olaylar: readonly OlayKaydi[];
  /** İstanbul günü (YYYY-MM-DD). */
  gun: string;
  simdi: number;
  kayitModu: boolean;
}

/**
 * 09:00 özeti için takvim bloğu (Telegram). Kaynak başına görünüm: `sayi` sayı, `saat` yalnız saat,
 * `baslik` saat + başlık (yalnız `ozel`). Sağlık kaynağında ve kayıt modunda başlık asla yazılmaz.
 */
export function takvimOzetBlogu(g: OzetGirdisi): string | null {
  const secim = kaynakSec(g.kaynaklar, g.simdi);
  const kaynak = new Map(g.kaynaklar.map(k => [k.id, k]));
  const bas = istanbulGunBasi(g.gun);
  const son = bas + GUN_MS;
  const gunun = gorunurOlaylar(g.olaylar, secim).filter(o => o.tumGun && o.baslangicGun !== undefined && o.bitisGun !== undefined
    ? o.baslangicGun <= g.gun && g.gun < o.bitisGun
    : o.baslangic < son && o.bitis > bas);
  if (gunun.length === 0) return null;
  const satirlar: string[] = [];
  let sayi = 0;
  for (const o of gunun) {
    const k = kaynak.get(o.kaynakId);
    let gorunum: TakvimTelegramGorunumu = g.kayitModu ? 'sayi' : k?.telegramGorunumu ?? 'sayi';
    if (gorunum === 'baslik' && k?.sinif !== 'ozel') gorunum = 'saat';
    if (gorunum === 'sayi') { sayi++; continue; }
    const zaman = o.tumGun ? 'Tüm gün' : o.baslangic < bas ? 'Sürüyor' : saat(o.baslangic);
    satirlar.push(gorunum === 'baslik' ? `• ${zaman} · ${baslikSatiri(o.baslik)}` : `• ${zaman}`);
  }
  if (sayi > 0) satirlar.push(satirlar.length === 0 ? `• ${sayi} etkinlik` : `• +${sayi} etkinlik`);
  return `Takvim\n${satirlar.join('\n')}`;
}
