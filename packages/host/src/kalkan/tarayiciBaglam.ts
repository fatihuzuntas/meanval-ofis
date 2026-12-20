import { adresSadelestir } from '@ofis/contracts';
import {
  KATEGORI_SIRASI, adresKategorisi, baslikKategorisi, govdeKategorisi, type TarayiciKategori,
} from './tarayiciSezgi.js';

export interface SekmeDurumu {
  /** Özette görünen adres (origin + path; sadeleşmezse ham, kısaltılmış). */
  adres: string | undefined;
  baslik: string | undefined;
  kategoriler: TarayiciKategori[];
}

interface IcSekme {
  adres: string | undefined;
  /** Son bilinen ham adres (sorgu dahil); aynı yol içinde sorgu değişince kategori yeniden hesaplanır. */
  ham: string | undefined;
  baslik: string | undefined;
  adresKat: TarayiciKategori[];
  baslikKat: TarayiciKategori[];
  govdeKat: TarayiciKategori[];
  /** Teyitsiz gezinme ya da güvenilmeyen kaynaktan kalan kategoriler; yalnız güvenilir adres yazımı düşürür. */
  kalanKat: TarayiciKategori[];
  /** Sonucu beklenen gezinmeden önceki durum (hata gelirse geri yüklenir). */
  onceki?: IcSekme | undefined;
}

const METIN_OKUYANLAR = new Set(['get_page_text', 'read_page', 'find']);
// Sekme bağlamı bloğu yalnız bu araçların sonucundan okunur; diğerlerinin metni sayfa denetimindedir.
const GUVENILIR_BAGLAM = new Set(['tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'computer', 'form_input']);
const JSON_LISTESI = new Set(['tabs_context_mcp', 'tabs_create_mcp']);
const GERI_ILERI = /^(?:back|forward)$/i;

function bosSekme(): IcSekme {
  return { adres: undefined, ham: undefined, baslik: undefined, adresKat: [], baslikKat: [], govdeKat: [], kalanKat: [] };
}

function birlesik(...kumeler: (readonly TarayiciKategori[])[]): TarayiciKategori[] {
  const kume = new Set(kumeler.flat());
  return KATEGORI_SIRASI.filter(k => kume.has(k));
}

function tumKategoriler(s: IcSekme): TarayiciKategori[] {
  return birlesik(s.adresKat, s.baslikKat, s.govdeKat, s.kalanKat);
}

export function sekmeKimligi(ham: unknown): number | undefined {
  if (typeof ham === 'number' && Number.isSafeInteger(ham)) return ham;
  if (typeof ham === 'string' && /^\d{1,15}$/.test(ham)) return Number(ham);
  return undefined;
}

function nesneMi(ham: unknown): ham is Record<string, unknown> {
  return typeof ham === 'object' && ham !== null && !Array.isArray(ham);
}

/** Sonuç metninin sonundaki sistem hatırlatması yok sayılır. */
function temizle(metin: string): string {
  const kes = metin.search(/<\\?system-reminder>/);
  return kes === -1 ? metin : metin.slice(0, kes);
}

/** Koşu başına tarayıcı durumu: sekmelerin son bilinen adresi, başlığı ve kategorileri. */
export class TarayiciBaglami {
  private readonly sekmeler = new Map<number, IcSekme>();
  cihazSecildi = false;
  sonAdres: string | undefined;
  sonSekme: number | undefined;

  kopya(): TarayiciBaglami {
    const yeni = new TarayiciBaglami();
    for (const [id, s] of this.sekmeler) yeni.sekmeler.set(id, { ...s, ...(s.onceki ? { onceki: { ...s.onceki } } : {}) });
    yeni.cihazSecildi = this.cihazSecildi;
    yeni.sonAdres = this.sonAdres;
    yeni.sonSekme = this.sonSekme;
    return yeni;
  }

  sekme(tabId: number | undefined): SekmeDurumu | undefined {
    const s = tabId === undefined ? undefined : this.sekmeler.get(tabId);
    if (!s) return undefined;
    return { adres: s.adres, baslik: s.baslik, kategoriler: tumKategoriler(s) };
  }

  private al(tabId: number): IcSekme {
    let s = this.sekmeler.get(tabId);
    if (!s) {
      s = bosSekme();
      this.sekmeler.set(tabId, s);
    }
    this.sonSekme = tabId;
    return s;
  }

  /** Güvenilir adres (gezinme sonucu, sekme bağlamı): teyitsiz kategoriler düşer. */
  private adresYaz(tabId: number, url: string): void {
    const s = this.al(tabId);
    const adres = adresSadelestir(url) ?? url.slice(0, 300);
    this.sonAdres = adres;
    s.kalanKat = [];
    s.onceki = undefined;
    if (s.ham === url) return;
    s.ham = url;
    s.adresKat = adresKategorisi(url);
    if (s.adres === adres) return;
    // Adres değişince eski başlık ve gövde işareti geçersiz.
    s.adres = adres;
    s.baslik = undefined;
    s.baslikKat = [];
    s.govdeKat = [];
  }

  /** Güvenilmeyen adres bilgisi: bilinmeyen sekmede adres olur, bilinen sekmede yalnız kategori ekler. */
  private adresIsaretle(tabId: number, url: string): void {
    const s = this.al(tabId);
    if (s.adres === undefined && s.onceki === undefined) {
      this.adresYaz(tabId, url);
      return;
    }
    s.kalanKat = birlesik(s.kalanKat, adresKategorisi(url));
  }

  private baslikYaz(tabId: number, baslik: string, guvenilir: boolean): void {
    const s = this.al(tabId);
    if (s.baslik === baslik) return;
    if (!guvenilir && s.baslik !== undefined) {
      s.kalanKat = birlesik(s.kalanKat, baslikKategorisi(baslik));
      return;
    }
    s.baslik = baslik;
    s.baslikKat = guvenilir ? baslikKategorisi(baslik) : birlesik(s.baslikKat, baslikKategorisi(baslik));
  }

  private govdeIsaretle(tabId: number, metin: string): void {
    const kat = govdeKategorisi(metin);
    if (kat.length === 0) return;
    const s = this.al(tabId);
    s.govdeKat = birlesik(s.govdeKat, kat);
  }

  /**
   * navigate girdisini sonuç gelmeden uygular (aynı adresle tekrar çağrı durumu değiştirmez). Eski kategoriler
   * sonuç teyit edene dek kalır; hata gelirse eski durum geri yüklenir. tabId'siz gezinmenin hedefi bilinmez: yazılmaz.
   */
  gezinmeUygula(tabId: number | undefined, url: string): void {
    if (tabId === undefined) return;
    const s = this.al(tabId);
    if (s.onceki !== undefined && s.ham === url) return;
    const onceki = s.onceki ?? { ...s, onceki: undefined };
    const kalan = tumKategoriler(s);
    const geri = GERI_ILERI.test(url.trim());
    Object.assign(s, bosSekme(), {
      onceki, kalanKat: kalan,
      ...(geri ? {} : { adres: adresSadelestir(url) ?? url.slice(0, 300), ham: url, adresKat: adresKategorisi(url) }),
    });
    if (!geri) this.sonAdres = s.adres;
  }

  sekmeKapat(tabId: number): void {
    this.sekmeler.delete(tabId);
    if (this.sonSekme === tabId) this.sonSekme = undefined;
  }

  /** Araç sonucunu ayrıştırır; tanınmayan ya da bozuk metin sessizce geçer. */
  sonucIsle(kisaAd: string, girdi: Record<string, unknown>, ham: string, hata: boolean): void {
    const girdiSekmesi = sekmeKimligi(girdi.tabId);
    if (hata) {
      if (kisaAd === 'navigate' && girdiSekmesi !== undefined) this.gezinmeGeriAl(girdiSekmesi);
      return;
    }
    const metin = temizle(ham);
    if (kisaAd === 'select_browser') {
      if (metin.trimStart().startsWith('Selected browser')) this.cihazSecildi = true;
      return;
    }
    if (kisaAd === 'tabs_close_mcp') {
      if (girdiSekmesi !== undefined) this.sekmeKapat(girdiSekmesi);
      return;
    }
    let calisan: number | undefined;
    if (GUVENILIR_BAGLAM.has(kisaAd)) {
      calisan = this.sekmeBaglamiIsle(metin);
      if (JSON_LISTESI.has(kisaAd)) this.jsonListesiIsle(metin);
    }
    const hedef = girdiSekmesi ?? calisan;
    if (kisaAd === 'navigate' && hedef !== undefined) {
      const url = /^\s*Navigated to (\S+)/.exec(metin)?.[1] ?? (typeof girdi.url === 'string' ? girdi.url : undefined);
      if (url !== undefined && !GERI_ILERI.test(url)) this.adresYaz(hedef, url);
    } else if (kisaAd === 'get_page_text') this.sayfaMetniIsle(metin, hedef);
    else if (METIN_OKUYANLAR.has(kisaAd)) {
      const id = hedef ?? this.sonSekme;
      if (id !== undefined) this.govdeIsaretle(id, metin);
    } else if (kisaAd === 'browser_batch') this.topluIsle(girdi, metin);
  }

  private gezinmeGeriAl(tabId: number): void {
    const s = this.sekmeler.get(tabId);
    if (s?.onceki !== undefined) this.sekmeler.set(tabId, s.onceki);
  }

  private sayfaMetniIsle(metin: string, tabId: number | undefined): void {
    const id = tabId ?? this.sonSekme;
    if (id === undefined) return;
    const ayrac = metin.indexOf('\n---\n');
    const bas = ayrac === -1 ? '' : metin.slice(0, ayrac);
    const url = /^URL: (\S+)/m.exec(bas)?.[1];
    const baslik = /^Title: "?(.*?)"?$/m.exec(bas)?.[1];
    if (url !== undefined) this.adresIsaretle(id, url);
    if (baslik !== undefined) this.baslikYaz(id, baslik, false);
    this.govdeIsaretle(id, ayrac === -1 ? metin : metin.slice(ayrac + 5));
  }

  /**
   * Toplu sonuçta hangi metnin hangi eyleme ait olduğu bilinmez: metin güvenilmez. Okuma eylemlerinin sekmesi tüm
   * metinle işaretlenir; tabId'li gezinmeler girdideki adresle teyit edilir.
   */
  private topluIsle(girdi: Record<string, unknown>, metin: string): void {
    const eylemler = Array.isArray(girdi.actions) ? girdi.actions : [];
    for (const eylem of eylemler) {
      if (!nesneMi(eylem) || typeof eylem.name !== 'string') continue;
      const ad = eylem.name.replace(/^mcp__claude-in-chrome__/, '');
      const ic = nesneMi(eylem.input) ? eylem.input : {};
      const id = sekmeKimligi(ic.tabId);
      if (ad === 'navigate' && id !== undefined && typeof ic.url === 'string' && !GERI_ILERI.test(ic.url)) {
        this.adresYaz(id, ic.url);
      } else if (METIN_OKUYANLAR.has(ad)) {
        const hedef = id ?? this.sonSekme;
        if (hedef !== undefined) this.govdeIsaretle(hedef, metin);
      }
    }
  }

  /** Metnin son "Tab Context:" bloğu (eklenti sonuca en sona ekler); çalışılan sekmeyi döndürür. */
  private sekmeBaglamiIsle(metin: string): number | undefined {
    const bas = metin.lastIndexOf('Tab Context:');
    if (bas === -1) return undefined;
    const blok = metin.slice(bas);
    for (const [, id, baslik, url] of blok.matchAll(/^\s*(?:[•*-]\s*)?tabId (\d+): "(.*)" \("([^"]*)"\)[ \t]*$/gm)) {
      const tabId = sekmeKimligi(id);
      if (tabId === undefined || url === undefined) continue;
      this.adresYaz(tabId, url);
      if (baslik !== undefined) this.baslikYaz(tabId, baslik, true);
    }
    const calisan = sekmeKimligi(/Executed on tabId: (\d+)/.exec(blok)?.[1]);
    if (calisan !== undefined) this.al(calisan);
    return calisan;
  }

  /** tabs_context_mcp / tabs_create_mcp JSON'u. */
  private jsonListesiIsle(metin: string): void {
    const bas = metin.indexOf('{');
    const son = metin.lastIndexOf('}');
    if (bas === -1 || son <= bas || !metin.includes('availableTabs')) return;
    let veri: unknown;
    try {
      veri = JSON.parse(metin.slice(bas, son + 1));
    } catch {
      return;
    }
    if (!nesneMi(veri) || !Array.isArray(veri.availableTabs)) return;
    for (const sekme of veri.availableTabs) {
      if (!nesneMi(sekme)) continue;
      const tabId = sekmeKimligi(sekme.tabId);
      if (tabId === undefined) continue;
      if (typeof sekme.url === 'string') this.adresYaz(tabId, sekme.url);
      if (typeof sekme.title === 'string') this.baslikYaz(tabId, sekme.title, true);
    }
  }
}
