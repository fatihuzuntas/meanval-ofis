// Google kaynağının senkronu: takvim listesi, olaylar (tam / artımlı syncToken, 410'da tam) ve görevler.
// Tam senkron günde bir (ufka yeni giren değişmemiş olaylar için) ya da syncToken yoksa yapılır.
import type { TakvimTelegramGorunumu } from '@ofis/contracts';
import { istanbulZamani } from '../../finans/tarih.js';
import { GoogleSenkronGecersiz, type GoogleApi, type GoogleGorev, type GoogleOlay } from '../../google/api.js';
import { GoogleHatasi } from '../../google/oauth.js';
import { gunEkle } from '../../zamanlayici/gunluk.js';
import type { TakvimDeposu } from './depo.js';
import {
  anCoz, GUN_MS, gunMu, istanbulGunBasi, type GorevGirdisi, type KaynakKaydi, type KaynakVeri, type OlayGirdisi,
} from './tipler.js';

const TAM_SENKRON_MS = GUN_MS;

function zamanCoz(z: GoogleOlay['start']): { an: number; gun?: string } | null {
  if (z?.date !== undefined) return gunMu(z.date) ? { an: istanbulGunBasi(z.date), gun: z.date } : null;
  const an = anCoz(z?.dateTime);
  return an === null ? null : { an };
}

/** Google olayını normalize eder; iptal edilmiş kayıt yalnız kimlikle gelebilir (null). */
export function googleOlayNormalize(o: GoogleOlay): OlayGirdisi | null {
  if (o.status === 'cancelled') return null;
  const bas = zamanCoz(o.start);
  if (bas === null) return null;
  const tumGun = bas.gun !== undefined;
  const son = o.end === undefined ? null : zamanCoz(o.end);
  const bitisGun = tumGun ? son?.gun ?? gunEkle(bas.gun ?? '', 1) : undefined;
  const bitis = tumGun && bitisGun !== undefined ? istanbulGunBasi(bitisGun) : son?.an ?? null;
  if (bitis === null || bitis < bas.an) return null;
  // Tekrarlanan oluşum özgün zamanıyla ayrılır; tekil kayıtta 0 (taşınınca aynı satır güncellenir).
  const ozgun = o.recurringEventId !== undefined ? zamanCoz(o.originalStartTime)?.an ?? bas.an : 0;
  return {
    extId: o.id, ozgunBaslangic: ozgun, baslangic: bas.an, bitis, tumGun, iptal: false, baslik: o.summary ?? '',
    ...(o.iCalUID === undefined ? {} : { icalUid: o.iCalUID }),
    ...(tumGun && bas.gun !== undefined && bitisGun !== undefined ? { baslangicGun: bas.gun, bitisGun } : {}),
  };
}

export interface SenkronBaglami {
  api: GoogleApi;
  depo: TakvimDeposu;
  simdi: number;
  ufukGun: number;
  /** Kaynağın görev yazım nesli: senkron süresince değişirse indirilen görev listesi eskidir, yazılmaz. */
  gorevNesli?: (kaynakId: string) => number;
}

function pencere(b: SenkronBaglami): { bas: number; son: number } {
  return { bas: b.simdi - GUN_MS, son: b.simdi + (b.ufukGun + 1) * GUN_MS };
}

function veriKur(veri: KaynakVeri, syncToken: string | null, tamSenkronAt?: number): KaynakVeri {
  const an = tamSenkronAt ?? veri.tamSenkronAt;
  return { harici: veri.harici, ad: veri.ad, hesap: veri.hesap, ...(syncToken === null ? {} : { syncToken }), ...(an === undefined ? {} : { tamSenkronAt: an }) };
}

async function tamSenkron(b: SenkronBaglami, k: KaynakKaydi, baglantiId: string): Promise<void> {
  const { bas, son } = pencere(b);
  const r = await b.api.olaylar(baglantiId, k.veri.harici, {
    timeMin: new Date(bas).toISOString(), timeMax: new Date(son).toISOString(),
  });
  const olaylar = r.olaylar.map(googleOlayNormalize).filter((o): o is OlayGirdisi => o !== null);
  b.depo.olaylariDegistir(k.id, olaylar, veriKur(k.veri, r.syncToken, b.simdi));
}

export async function googleTakvimSenkron(b: SenkronBaglami, k: KaynakKaydi): Promise<void> {
  const baglantiId = k.baglantiId;
  if (baglantiId === null) return;
  const { syncToken, tamSenkronAt } = k.veri;
  if (syncToken === undefined || tamSenkronAt === undefined || b.simdi - tamSenkronAt >= TAM_SENKRON_MS) {
    await tamSenkron(b, k, baglantiId);
    return;
  }
  let r: Awaited<ReturnType<GoogleApi['olaylar']>>;
  try {
    r = await b.api.olaylar(baglantiId, k.veri.harici, { syncToken });
  } catch (hata) {
    if (!(hata instanceof GoogleSenkronGecersiz)) throw hata;
    // İndirme başarısız olursa son başarılı önbellek korunur.
    await tamSenkron(b, k, baglantiId);
    return;
  }
  const { bas, son } = pencere(b);
  const yazilacak: OlayGirdisi[] = [];
  const silinecek: string[] = [];
  for (const ham of r.olaylar) {
    const o = googleOlayNormalize(ham);
    if (o !== null && o.bitis > bas && o.baslangic < son) yazilacak.push(o);
    else silinecek.push(ham.id);
  }
  b.depo.olaylariIsle(k.id, yazilacak, silinecek, veriKur(k.veri, r.syncToken));
}

/** İstanbul gününün başı (bugün tamamlananlar bu andan sonra tamamlanmıştır). */
export function bugunBasi(simdi: number): number {
  return istanbulGunBasi(istanbulZamani(simdi).gun);
}

/**
 * Google görevini önbellek girdisine çevirir. Silinen ve bugünden önce tamamlanan görev null.
 * Tamamlanma anı yoksa (beklenmedik yanıt) `simdi` sayılır.
 */
export function googleGorevNormalize(g: GoogleGorev, simdi: number): GorevGirdisi | null {
  if (g.deleted === true) return null;
  const tamamlandiAt = g.status === 'completed' ? anCoz(g.completed) ?? simdi : undefined;
  if (tamamlandiAt !== undefined && tamamlandiAt < bugunBasi(simdi)) return null;
  // Tasks API vadeyi yalnız gün olarak tutar (saat bilgisi API'de yok).
  const gun = g.due?.slice(0, 10);
  return {
    extId: g.id, baslik: g.title ?? '', vadeGun: gun !== undefined && gunMu(gun) ? gun : null, vadeAni: null,
    ...(g.notes === undefined || g.notes === '' ? {} : { not: g.notes }),
    ...(tamamlandiAt === undefined ? {} : { tamamlandiAt }),
  };
}

/**
 * Tamamlanmamışlar + bugün tamamlananlar (iki istek: açık liste ve `completedMin` süzgeçli tamamlananlar).
 * Aynı görev iki listede görünürse tamamlanan kopya geçerlidir. İndirme sürerken bu kaynağa yazım
 * önbelleği güncellediyse sonuç atılır (yazım daha yenidir; sonraki senkron tazeler).
 */
export async function googleGorevSenkron(b: SenkronBaglami, k: KaynakKaydi): Promise<void> {
  if (k.baglantiId === null) return;
  const nesil = b.gorevNesli?.(k.id);
  const acik = await b.api.gorevler(k.baglantiId, k.veri.harici);
  const biten = await b.api.tamamlananGorevler(k.baglantiId, k.veri.harici, new Date(bugunBasi(b.simdi)).toISOString());
  const gorulen = new Set<string>();
  const girdiler: GorevGirdisi[] = [];
  if (b.gorevNesli !== undefined && b.gorevNesli(k.id) !== nesil) return;
  for (const g of [...biten, ...acik]) {
    const girdi = gorulen.has(g.id) ? null : googleGorevNormalize(g, b.simdi);
    gorulen.add(g.id);
    if (girdi !== null) girdiler.push(girdi);
  }
  b.depo.gorevleriDegistir(k.id, girdiler);
}

/**
 * Bağlantının takvim ve görev listelerini kaynak satırlarıyla eşitler; kaybolan liste önbelleğiyle silinir.
 * D9 googleKaynak.ts:104: iki tür bağımsızdır. Yalnız takvim izni verilmişse (Tasks 403) takvimler yine
 * eklenir; başarısız türün mevcut kaynakları silinmez. Yeniden bağlanma hatası ya da iki türün birden
 * başarısız olması fırlatılır.
 */
export async function googleKaynaklariEsitle(
  b: SenkronBaglami, baglantiId: string, varsayilanGorunum: TakvimTelegramGorunumu,
): Promise<void> {
  const [takvimSonucu, listeSonucu] = await Promise.allSettled([b.api.takvimler(baglantiId), b.api.gorevListeleri(baglantiId)]);
  for (const r of [takvimSonucu, listeSonucu]) {
    if (r.status === 'rejected' && r.reason instanceof GoogleHatasi && r.reason.kod === 'yeniden_baglan') throw r.reason;
  }
  if (takvimSonucu.status === 'rejected' && listeSonucu.status === 'rejected') throw takvimSonucu.reason;
  const takvimler = takvimSonucu.status === 'fulfilled' ? takvimSonucu.value : null;
  const listeler = listeSonucu.status === 'fulfilled' ? listeSonucu.value : null;
  const eskiHesap = b.depo.kaynaklar().find(k => k.baglantiId === baglantiId)?.veri.hesap ?? '';
  const birincil = takvimler?.find(t => t.birincil);
  if (birincil !== undefined) b.depo.baglantiHesabiYaz(baglantiId, birincil.id);
  const hesap = takvimler === null ? eskiHesap : birincil?.ad ?? '';
  const gorulen = new Set<string>();
  for (const t of takvimler ?? []) {
    gorulen.add(b.depo.kaynakBulVeyaEkle({
      tur: 'google', icerik: 'takvim', baglantiId, varsayilanGorunum, veri: { harici: t.id, ad: t.ad, hesap },
    }).id);
  }
  for (const l of listeler ?? []) {
    gorulen.add(b.depo.kaynakBulVeyaEkle({
      tur: 'google', icerik: 'gorev', baglantiId, varsayilanGorunum, veri: { harici: l.id, ad: l.ad, hesap },
    }).id);
  }
  // Yalnız başarıyla listelenen türün kaybolan kaynakları silinir.
  const esitlenen = new Set<string>([...(takvimler === null ? [] : ['takvim']), ...(listeler === null ? [] : ['gorev'])]);
  for (const k of b.depo.kaynaklar()) {
    if (k.baglantiId === baglantiId && esitlenen.has(k.icerik) && !gorulen.has(k.id)) b.depo.kaynakSil(k.id);
  }
}
