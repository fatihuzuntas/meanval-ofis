// İlan kipi (iş taraması oturumu) Chrome kararı: okuma sorusuz; form doldurma ve satırsız yazı yalnız son bilinen
// adresi izinli kaynak olan sekmede sorusuz; izinli kaynağa gezinme sorusuz (4 Ara 2026, kullanıcı: LinkedIn serbest);
// tıklama, tuş, yükleme ve JavaScript bugünkü onaylı kararda kalır. Buradaki `sor` sonuçlarını kalkan.ts
// `ILAN_SORUSUZ` açıkken izne çevirir (4 Ara 2026; ödeme kararı hariç); bugünkü kararın reddi aynen kalır.
// Yalnız `ilan.baslat`'ın açtığı oturumun kalkanına verilir; elle açılan terminalde bu dal hiç çalışmaz.
import type { KancaKalkanSorParams, KancaKalkanSorSonucu } from '@ofis/contracts';
import { yolKapsar, type IlanGezinmeKaynagi } from '../kisisel/ilan/uyum.js';

/** Ana makine; `altAlan` true ise `.` sınırlı alt alan adları da, değilse yalnız `www.`; `yolOneki` segment sınırında. */
export type IlanGezinmeIzni = IlanGezinmeKaynagi;

export interface IlanKipi {
  anaMakineler: readonly IlanGezinmeIzni[];
}

/** İstemcinin Chrome sonucundan çıkardığı sekme adresi (köken + yol); `null` adres bilinmiyor demektir. */
export interface SekmeAdresi {
  tabId: number;
  adres: string | null;
}

/** İstemci `computer` `type` metninde satır sonu, denetim karakteri ya da metin dışı değer görünce `yontem`'e bunu yazar. */
export const SATIR_SONU = 'satir_sonu';

export type TarayiciKipi = 'serbest' | 'onayli';

const IZIN: KancaKalkanSorSonucu = { karar: 'izin' };
const DIS_GEZINME = 'İş taraması izinli ilan kaynaklarının dışına gidiyor; onay gerekiyor.';
const SATIRLI_YAZI = 'Satır sonlu yazı formu gönderebilir; onay gerekiyor.';
const SEKME_SINIRI = 256;
/** Sonucunda eklentinin sekme bağlamını taşıyan Chrome araçları; istemci ve host yalnız bunlardan adres alır. */
export const GUVENILIR_BAGLAM: ReadonlySet<string> = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'computer', 'form_input']);
// Sayfayı yerinde bırakan computer eylemleri (satırsız type form gibi yerinde yazar); diğerleri sayfayı değiştirebilir.
const YERINDE_EYLEMLER = new Set(['screenshot', 'scroll', 'scroll_to', 'zoom', 'wait', 'type']);
// Yol önekli izinde kodlanmış ayırıcı ya da üst dizin başka şirketin yoluna çıkabilir.
const KODLU_AYIRICI = /%2f|%5c|\.\./i;
// Var olan sekmelerin adresini değiştirmeyen araçlar; diğer her araç çalışınca sekme adresi yeni sonuca dek bilinmez.
const SEKME_KORUYAN = new Set([
  'get_page_text', 'read_page', 'find', 'tabs_context_mcp', 'tabs_create_mcp', 'read_console_messages',
  'read_network_requests', 'list_connected_browsers', 'select_browser',
]);

const uyar = (makine: string, izinli: string): boolean => makine === izinli || makine.endsWith('.' + izinli);
const temizMakine = (u: URL): string => u.hostname.toLowerCase().replace(/\.+$/, '');

function ayristir(adres: string): URL | undefined {
  try { return new URL(adres); } catch { return undefined; }
}

/** Gezinme: https, kimlik bilgisiz, portsuz, izinli ana makine ve yol serbest; gerisi sor. */
function gezinmeKarari(url: string | undefined, kipi: IlanKipi): KancaKalkanSorSonucu | 'serbest' {
  const u = url === undefined ? undefined : ayristir(url.trim());
  if (u === undefined || u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '') {
    return { karar: 'sor', gerekce: DIS_GEZINME };
  }
  const makine = temizMakine(u);
  const izinli = kipi.anaMakineler.some(({ anaMakine, altAlan, yolOneki }) => {
    const i = anaMakine.toLowerCase();
    const makineUyar = altAlan ? uyar(makine, i) : makine === i || makine === 'www.' + i;
    return makineUyar && (yolOneki === undefined || (!KODLU_AYIRICI.test(u.pathname) && yolKapsar(u.pathname, yolOneki)));
  });
  return izinli ? 'serbest' : { karar: 'sor', gerekce: DIS_GEZINME };
}

/** Araç sekmenin sayfasını değiştirebilir mi (tıklama, tuş, gezinme, JavaScript, yükleme); form ve satırsız yazı hayır. */
function sayfaDegistirir(kisaAd: string, olgular: KancaKalkanSorParams['olgular']): boolean {
  if (SEKME_KORUYAN.has(kisaAd) || kisaAd === 'form_input') return false;
  if (kisaAd !== 'computer') return true;
  const eylem = olgular.eylem?.trim().toLowerCase() ?? '';
  return !YERINDE_EYLEMLER.has(eylem) || (eylem === 'type' && olgular.yontem === SATIR_SONU);
}

/**
 * Terminal başına sekmelerin son bilinen adresi; yalnız güvenilir aracın PostToolUse'unda istemcinin bildirdiği
 * köken + yol. Sayfayı değiştiren aracın kendi sonucu gezinme bitmeden alınmış olabilir: o sekme (sekmesizse
 * hepsi) sonraki aracın Pre'sine dek bekler, araya giren sonuç adres yazmaz. Chrome araçları sırayla çalışır.
 */
export class IlanSekmeleri {
  readonly #adresler = new Map<number, string>();
  readonly #bekleyen = new Set<number>();
  #hepsiBekliyor = false;

  bildir(kisaAd: string, sekmeler: readonly SekmeAdresi[]): void {
    if (!GUVENILIR_BAGLAM.has(kisaAd)) return;
    for (const { tabId, adres } of sekmeler) {
      this.#adresler.delete(tabId);
      if (adres === null || this.#hepsiBekliyor || this.#bekleyen.has(tabId)) continue;
      if (this.#adresler.size >= SEKME_SINIRI) {
        const eski = this.#adresler.keys().next();
        if (eski.done !== true) this.#adresler.delete(eski.value);
      }
      this.#adresler.set(tabId, adres);
    }
  }

  /** Çalışmasına izin verilen araç sekmeyi değiştirebilir: adresi sonraki sonuca dek bilinmez; sekmesizse hepsi. */
  eylemOncesi(kisaAd: string, olgular: KancaKalkanSorParams['olgular'], tabId: number | undefined): void {
    // Yeni Pre önceki aracın bittiğini gösterir; onun bekleyişi düşer (onaylanmayan araç da sonsuz bekletmez).
    this.#hepsiBekliyor = false;
    if (tabId === undefined) this.#bekleyen.clear();
    else this.#bekleyen.delete(tabId);
    if (!SEKME_KORUYAN.has(kisaAd)) {
      if (tabId === undefined) this.#adresler.clear();
      else this.#adresler.delete(tabId);
    }
    if (!sayfaDegistirir(kisaAd, olgular)) return;
    if (tabId === undefined) this.#hepsiBekliyor = true;
    else if (this.#bekleyen.size < SEKME_SINIRI) this.#bekleyen.add(tabId);
    else this.#hepsiBekliyor = true;
  }

  adres(tabId: number | undefined): string | undefined {
    return tabId === undefined ? undefined : this.#adresler.get(tabId);
  }
}

/**
 * Cihaz seçimi doğrulandıktan sonra çağrılır; `bugunku(kip)` kalkanın ortak tarayıcı kararıdır, `sekmeAdresi`
 * hedef sekmenin son bilinen adresidir. Yalnız navigate, form_input ve computer:type ilan kuralına uğrar; okuma
 * araçları zaten serbest, tıklama/tuş/yükleme/JavaScript bugünkü onaylı kararda kalır (`ILAN_SORUSUZ` açıkken
 * kalkan `sor`'u izne çevirir). Bugünkü kararın reddi (ör. tabId'siz gezinme) ilan kipinde de ret.
 */
export function ilanKipiyle(
  kisaAd: string, olgular: KancaKalkanSorParams['olgular'], kipi: IlanKipi, sekmeAdresi: string | undefined,
  bugunku: (kip: TarayiciKipi) => KancaKalkanSorSonucu,
): KancaKalkanSorSonucu {
  const yazi = kisaAd === 'computer' && olgular.eylem?.trim().toLowerCase() === 'type';
  if (kisaAd === 'form_input' || yazi) {
    // Yazılan veri yalnız adresi bilinen izinli sekmeye sorusuz gider.
    const sekme = sekmeAdresi === undefined ? undefined : gezinmeKarari(sekmeAdresi, kipi);
    if (yazi && olgular.yontem === SATIR_SONU) return { karar: 'sor', gerekce: SATIRLI_YAZI };
    return sekme === 'serbest' ? IZIN : bugunku('onayli');
  }
  if (kisaAd !== 'navigate') return bugunku('onayli');
  const gezinme = gezinmeKarari(olgular.url, kipi);
  if (gezinme === 'serbest') return bugunku('serbest');
  if (gezinme.karar === 'reddet') return gezinme;
  const sonuc = bugunku('onayli');
  return sonuc.karar === 'reddet' ? sonuc : gezinme;
}
