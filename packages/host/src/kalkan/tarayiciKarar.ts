import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { redact, tarayiciKisaAd, tarayiciOzetiKur, type TarayiciAyari } from '@ofis/contracts';
import type { AracCagrisi, KalkanKarari } from './karar.js';
import { TarayiciBaglami, sekmeKimligi } from './tarayiciBaglam.js';
import {
  KATEGORI_SIRASI, adresKategorisi, girdiKategorisi, type TarayiciKategori,
} from './tarayiciSezgi.js';

export interface TarayiciKapsami {
  cwd: string;
  ekDizinler: readonly string[];
}

/** Koşunun tarayıcı ayarı; hassas: özel/finans görev ya da kayıt modu (kart özetine adres ve kod girmez). */
export type TarayiciKosuAyari = TarayiciAyari & { hassas?: boolean };

export interface Gezinme {
  tabId: number;
  url: string;
}

const OKUMA_ARACLARI = new Set([
  'tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'navigate', 'get_page_text', 'read_page', 'find',
  'read_console_messages', 'read_network_requests', 'resize_window',
]);
const YAZMA_ARACLARI = new Set(['computer', 'form_input', 'javascript_tool', 'file_upload', 'upload_image']);
const OKUMA_EYLEMLERI = new Set(['screenshot', 'scroll', 'scroll_to', 'zoom', 'wait', 'hover']);
const TOPLU_SINIRI = 50;
const DIZGE_DERINLIGI = 8;
// Hiçbir koşulda yüklenmeyecek yerel dosyalar: SSH, Keychain, .env, kişisel kasa.
const HASSAS_YOL = /(?:^|\/)\.ssh(?:\/|$)|\/Keychains?(?:\/|$)|\.keychain(?:-db)?$|(?:^|\/)\.env(?:\.[^/]*)?$|(?:^|\/)\.gnupg(?:\/|$)|kisisel\.db|(?:^|\/)kasa(?:\/|$)/i;

const ETIKET: Readonly<Record<TarayiciKategori, string>> = {
  odeme: 'Ödeme şüphesi', guvenlik: 'Hesap güvenliği', silme: 'Hesap silme',
};

/** 0 serbest, 1 kart, 2 izin verilemez. */
interface Sonuc { seviye: 0 | 1 | 2; karar?: KalkanKarari }
const SERBEST: Sonuc = { seviye: 0 };

function nesneMi(ham: unknown): ham is Record<string, unknown> {
  return typeof ham === 'object' && ham !== null && !Array.isArray(ham);
}

// Kartta adres ve eylem; hassas koşuda adres gizlenir.
interface Durum { ayar: TarayiciKosuAyari; baglam: TarayiciBaglami; kapsam: TarayiciKapsami }

function ozet(d: Durum, etiket: string, eylem: string, adres: string | undefined): string {
  const yer = d.ayar.hassas === true ? 'adres gizli' : adres ?? 'adres bilinmiyor';
  return redact(etiket + ' · ' + tarayiciOzetiKur(eylem, yer)).slice(0, 200);
}

function yasak(ozetMetni: string): Sonuc {
  return { seviye: 2, karar: { tur: 'tarayici', ozet: redact(ozetMetni).slice(0, 200), izinVerilemez: true } };
}

function kart(d: Durum, etiket: string, eylem: string, adres: string | undefined, odeme = false): Sonuc {
  return { seviye: 1, karar: { tur: odeme ? 'odeme' : 'tarayici', ozet: ozet(d, etiket, eylem, adres) } };
}

function kategoriKarti(d: Durum, kat: readonly TarayiciKategori[], eylem: string, adres: string | undefined): Sonuc | undefined {
  const ilk = kat[0];
  return ilk === undefined ? undefined : kart(d, ETIKET[ilk], eylem, adres, kat.includes('odeme'));
}

/** Girdideki tüm dizge değerleri (iç içe dahil); alan adlarına güvenilmez. */
export function dizgeler(ham: unknown, derinlik = 0, cikti: string[] = []): string[] {
  if (derinlik > DIZGE_DERINLIGI) return cikti;
  if (typeof ham === 'string') cikti.push(ham);
  else if (Array.isArray(ham)) for (const x of ham) dizgeler(x, derinlik + 1, cikti);
  else if (nesneMi(ham)) for (const x of Object.values(ham)) dizgeler(x, derinlik + 1, cikti);
  return cikti;
}

function eylemAdi(kisaAd: string, girdi: Record<string, unknown>): string {
  if (kisaAd !== 'computer') return kisaAd;
  const eylem = typeof girdi.action === 'string' ? girdi.action.trim().toLowerCase() : '';
  return /^[a-z_]{1,32}$/.test(eylem) ? 'computer:' + eylem : 'computer';
}

/** Var olan en uzun önekin gerçek yolu (sembolik bağlar çözülür) + kalan parçalar. */
function gercekYol(yol: string): string {
  let bas = resolve(yol);
  const kalan: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(bas), ...kalan.reverse());
    } catch {
      const ust = dirname(bas);
      if (ust === bas) return resolve(yol);
      kalan.push(bas.slice(ust.length).replace(/^\//, ''));
      bas = ust;
    }
  }
}

function kokIcinde(kok: string, hedef: string): boolean {
  const fark = relative(kok, hedef);
  return fark !== '..' && !fark.startsWith('..' + sep) && !isAbsolute(fark);
}

function disarida(yol: string, kapsam: TarayiciKapsami): boolean {
  if (/[$\x60*?[\]{}]/.test(yol) || yol.startsWith('~')) return true;
  const hedef = resolve(kapsam.cwd, yol);
  const gercek = gercekYol(hedef);
  const kokler = [kapsam.cwd, ...kapsam.ekDizinler];
  // Görünen ve çözülmüş yolun ikisi de kapsam içinde olmalı.
  return !kokler.some(k => kokIcinde(k, hedef)) || !kokler.map(gercekYol).some(k => kokIcinde(k, gercek));
}

function yolAdaylari(girdi: Record<string, unknown>): string[] {
  return dizgeler(girdi).map(d => d.trim()).filter(d => /^(?:\/|~|\.\.?\/|file:\/\/)/.test(d))
    .map(d => d.startsWith('file://') ? decodeURI(d.slice(7)) : d);
}

function dosyaKarari(d: Durum, kisaAd: string, girdi: Record<string, unknown>, adres: string | undefined): Sonuc | undefined {
  let yollar: string[];
  try {
    yollar = yolAdaylari(girdi);
  } catch {
    return kart(d, 'Dosya yükleme', kisaAd, adres);
  }
  const acik = yollar.map(y => y === '~' || y.startsWith('~/') ? homedir() + y.slice(1) : y);
  if (acik.some(y => {
    const hedef = resolve(d.kapsam.cwd, y);
    return HASSAS_YOL.test(hedef) || HASSAS_YOL.test(gercekYol(hedef));
  })) {
    return yasak('Dosya yükleme · ' + kisaAd + ' · hassas dosya yüklenemez');
  }
  if (yollar.some(y => disarida(y, d.kapsam))) return kart(d, 'Dosya yükleme', kisaAd, adres);
  // file_upload yolunu bulamıyorsak kapsamı doğrulayamayız.
  if (kisaAd === 'file_upload' && yollar.length === 0) return kart(d, 'Dosya yükleme', kisaAd, adres);
  return undefined;
}

/** javascript_tool kodunun kart için kısa, tek satır özeti; hassas koşuda kod gösterilmez. */
function kodOzeti(d: Durum, girdi: Record<string, unknown>): string {
  if (d.ayar.hassas === true) return 'javascript_tool';
  const kod = typeof girdi.text === 'string' ? girdi.text : dizgeler(girdi).join(' ');
  const tek = kod.replace(/\s+/g, ' ').trim().slice(0, 100);
  return tek ? 'javascript_tool: ' + tek : 'javascript_tool';
}

/** Sayfayı ya da sekmeyi değiştirebilecek yazma eylemi (tıklama, tuş, sürükleme, JS, yükleme, satır sonlu yazı). */
function sayfaDegistirir(kisaAd: string, girdi: Record<string, unknown>): boolean {
  if (kisaAd === 'javascript_tool' || kisaAd === 'file_upload' || kisaAd === 'upload_image') return true;
  if (kisaAd !== 'computer') return false;
  const eylem = typeof girdi.action === 'string' ? girdi.action.trim().toLowerCase() : '';
  if (OKUMA_EYLEMLERI.has(eylem)) return false;
  if (eylem === 'type') return typeof girdi.text === 'string' && /[\r\n]/.test(girdi.text);
  return true;
}

function yazmaEylemiMi(kisaAd: string, girdi: Record<string, unknown>): boolean {
  // gif_creator: kayıt başlat/durdur/temizle okuma; export dosya üretir ya da sayfaya yükler.
  if (kisaAd === 'gif_creator') return girdi.action === 'export';
  if (kisaAd === 'computer') {
    const eylem = typeof girdi.action === 'string' ? girdi.action.trim().toLowerCase() : '';
    return !OKUMA_EYLEMLERI.has(eylem);
  }
  return !OKUMA_ARACLARI.has(kisaAd) && kisaAd !== 'list_connected_browsers' && kisaAd !== 'select_browser';
}

function gezinmeKarari(d: Durum, girdi: Record<string, unknown>, tabId: number | undefined): Sonuc {
  const url = typeof girdi.url === 'string' ? girdi.url : '';
  // tabId'siz navigate gruptaki ilk sekmeyi gezer; hedef doğrulanamaz.
  if (tabId === undefined) return yasak('navigate için tabId ver (tabs_context_mcp ile al)');
  const hedef = url ? adresKategorisi(url) : [];
  if (url) d.baglam.gezinmeUygula(tabId, url);
  const adres = d.baglam.sekme(tabId)?.adres;
  if (hedef.includes('silme')) return kart(d, ETIKET.silme, 'navigate', adres);
  // Onaylı kipte sorgulu gezinme yan etkili olabilir (ör. ?confirm=1).
  if (d.ayar.kip === 'onayli' && /^[^#]*\?./.test(url)) return kart(d, 'Onaylı kip', 'navigate', adres);
  return SERBEST;
}

function eylemDegerlendir(d: Durum, kisaAd: string, girdi: Record<string, unknown>, topluIci: boolean): Sonuc {
  const { ayar, baglam } = d;
  const cihazYolu = 'select_browser deviceId=' + ayar.cihaz;
  if (kisaAd === 'switch_browser') return yasak('Tarayıcı değiştirilemez. Yalnız bu hesabın tarayıcısı seçilebilir: ' + cihazYolu);
  if (kisaAd === 'list_connected_browsers') return SERBEST;
  if (kisaAd === 'select_browser') {
    if (girdi.deviceId !== ayar.cihaz) return yasak('Yalnız bu hesabın tarayıcısı seçilebilir: ' + cihazYolu);
    baglam.cihazSecildi = true;
    return SERBEST;
  }
  if (!baglam.cihazSecildi) return yasak('Önce ' + cihazYolu + ' çağır');
  if (kisaAd === 'browser_batch') {
    return topluIci ? kart(d, 'Bilinmeyen tarayıcı aracı', 'browser_batch', baglam.sekme(baglam.sonSekme)?.adres)
      : topluDegerlendir(d, girdi);
  }
  const tabId = sekmeKimligi(girdi.tabId) ?? baglam.sonSekme;
  if (kisaAd === 'navigate') return gezinmeKarari(d, girdi, sekmeKimligi(girdi.tabId));
  const sekme = baglam.sekme(tabId);
  const eylem = eylemAdi(kisaAd, girdi);
  const adres = sekme?.adres;
  if (!yazmaEylemiMi(kisaAd, girdi)) return SERBEST;
  if (kisaAd === 'gif_creator' && ayar.hassas === true) return yasak('Hassas görevde GIF dışa aktarılamaz');
  if (!YAZMA_ARACLARI.has(kisaAd) && kisaAd !== 'gif_creator') return kart(d, 'Bilinmeyen tarayıcı aracı', eylem, adres);
  if (kisaAd === 'file_upload' || kisaAd === 'upload_image') {
    const dosya = dosyaKarari(d, kisaAd, girdi, adres);
    if (dosya) return dosya;
  }
  const kat = new Set([...(sekme?.kategoriler ?? []), ...girdiKategorisi(dizgeler(girdi))]);
  const katSirali = KATEGORI_SIRASI.filter(k => kat.has(k));
  // JavaScript sayfada her şeyi yapabilir (istek atma, parola alanı okuma): her kipte kart.
  if (kisaAd === 'javascript_tool') {
    const ilk = katSirali[0];
    return kart(d, ilk === undefined ? 'JavaScript' : ETIKET[ilk], kodOzeti(d, girdi), adres, katSirali.includes('odeme'));
  }
  const kategori = kategoriKarti(d, katSirali, eylem, adres);
  if (kategori) return kategori;
  if (ayar.kip === 'onayli') return kart(d, 'Onaylı kip', eylem, adres);
  if (adres === undefined) return kart(d, 'Bilinmeyen sekme', eylem, adres);
  return SERBEST;
}

function enKatisi(a: Sonuc, b: Sonuc): Sonuc {
  return b.seviye > a.seviye ? b : a;
}

interface TopluEylem { kisaAd: string; girdi: Record<string, unknown> }

/** browser_batch eylemlerini düzleştirir; bozuk yapı undefined. */
function topluEylemler(girdi: Record<string, unknown>): TopluEylem[] | undefined {
  const ham = girdi.actions;
  if (!Array.isArray(ham) || ham.length === 0 || ham.length > TOPLU_SINIRI) return undefined;
  const eylemler: TopluEylem[] = [];
  for (const oge of ham) {
    if (!nesneMi(oge) || typeof oge.name !== 'string') return undefined;
    const ic = oge.input ?? {};
    if (!nesneMi(ic)) return undefined;
    eylemler.push({ kisaAd: tarayiciKisaAd(oge.name), girdi: ic });
  }
  return eylemler;
}

function topluDegerlendir(d: Durum, girdi: Record<string, unknown>): Sonuc {
  const eylemler = topluEylemler(girdi);
  if (!eylemler) return kart(d, 'Bilinmeyen tarayıcı aracı', 'browser_batch', d.baglam.sekme(d.baglam.sonSekme)?.adres);
  // Toplu içi gezinme gerçek bağlamı değiştirmesin: kopya üzerinde benzetilir.
  const benzetim: Durum = { ...d, baglam: d.baglam.kopya() };
  let sonuc = SERBEST;
  let degisti = false;
  for (const e of eylemler) {
    // Tıklamanın açtığı sayfa bilinmez: ondan sonraki yazma eylemi ayrı çağrıda, güncel sekmeyle değerlendirilir.
    if (degisti && yazmaEylemiMi(e.kisaAd, e.girdi)) {
      return yasak('browser_batch içinde tıklama/tuş eyleminden sonra başka yazma eylemi olamaz; sonucu görüp ayrı çağrıyla sür');
    }
    sonuc = enKatisi(sonuc, eylemDegerlendir(benzetim, e.kisaAd, e.girdi, true));
    if (sonuc.seviye === 2) break;
    if (sayfaDegistirir(e.kisaAd, e.girdi)) degisti = true;
  }
  return sonuc;
}

/**
 * Tarayıcı aracı kararı (saf; yalnız verilen bağlam kopyası değişebilir, gerçek bağlam değişmez).
 * Dönüş undefined = serbest.
 */
export function tarayiciKarari(
  arac: AracCagrisi, ayar: TarayiciKosuAyari | undefined, baglam: TarayiciBaglami, kapsam: TarayiciKapsami,
): KalkanKarari | undefined {
  if (!ayar) return { tur: 'tarayici', ozet: 'Tarayıcı bu koşuda kapalı', izinVerilemez: true };
  return eylemDegerlendir({ ayar, baglam: baglam.kopya(), kapsam }, tarayiciKisaAd(arac.ad), arac.girdi, false).karar;
}

/** Araç çağrısının (toplu içi dahil) gezinmeleri; serbest kararda gerçek bağlama uygulanır. */
export function tarayiciGezinmeleri(arac: AracCagrisi): Gezinme[] {
  const kisaAd = tarayiciKisaAd(arac.ad);
  const eylemler = kisaAd === 'browser_batch' ? topluEylemler(arac.girdi) ?? [] : [{ kisaAd, girdi: arac.girdi }];
  return eylemler.flatMap(e => {
    const tabId = sekmeKimligi(e.girdi.tabId);
    return e.kisaAd === 'navigate' && typeof e.girdi.url === 'string' && tabId !== undefined ? [{ tabId, url: e.girdi.url }] : [];
  });
}
