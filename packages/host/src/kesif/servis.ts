// Keşif servisi: aday alanlar (elle + otomatik kaynaklar), sıralı tarama (eşzamanlılık 1, tek uçuş),
// okuma anında birleşen liste ve isimsiz `kesif.guncellendi` olayı. Model çağrısı hiçbir yolda yok.
import {
  KESIF_BAYAT_GUN, KESIF_ELLE_AZAMI, KESIF_UYARI_ESIGI_GUN, KesifAgHataKoduSemasi, type KesifAdres, type KesifAlani,
  type KesifAlanEkleParams, type KesifAlanSilParams, type KesifAlanYazimSonucu, type KesifListeParams,
  type KesifListeSonucu, type KesifSicil, type KesifSicilDurumu, type KesifTaraParams, type KesifTaraSonucu,
  type KesifUyarisi, type Olay,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';
import { gunFarki, istanbulGunu } from '../finans/tarih.js';
import type { OlayYazici } from '../olayYazici.js';
import { alanAdiNormalize, kayitliAlan } from './alanAdi.js';
import { KesifDepo, type DnsSatiri, type KesifAnligi } from './depo.js';
import type { DnsToplayici } from './dnsToplayici.js';
import { KesifHatasi } from './hata.js';
import { adaylariTopla, type AdayGirdisi, type KesifAdayi } from './kaynaklar.js';
import type { SicilToplayici } from './rdap.js';
import { RDAP_BOOTSTRAP_TARIHI } from './rdapKokleri.js';
import { GUN_MS, uyariBelirle, vadesiGeldi, type TaramaDurumu } from './takvim.js';

export const GIZLI_KESIF: KesifListeSonucu = {
  gizli: true, observedAt: null, taraniyor: false, uyariEsigiGun: KESIF_UYARI_ESIGI_GUN,
  bootstrapTarihi: RDAP_BOOTSTRAP_TARIHI, alanlar: [],
};

const UYARI_SIRASI: Readonly<Record<KesifUyarisi, number>> = { gecti: 0, yaklasiyor: 1, bilinmiyor: 2, yok: 3 };
const DizgeListesi = z.array(z.string()).catch([]);
/** `kesif.liste` yük bütçesi; masaüstü IPC çerçevesi 1 MiB'ta keser, zarf ve kaçış payı kalır. */
export const KESIF_LISTE_BAYT_BUTCESI = 700_000;

const baytBoyu = (d: unknown): number => Buffer.byteLength(JSON.stringify(d), 'utf8');

/** Saklı bitişin İstanbul günü; bozuk ya da gün hesabının taşıyamayacağı değer null (yalnız o alan etkilenir). */
function bitisGunu(bitis: string | null, bugun: string): string | null {
  if (bitis === null) return null;
  const ms = Date.parse(bitis);
  if (!Number.isFinite(ms)) return null;
  try {
    const gun = istanbulGunu(ms);
    gunFarki(gun, bugun);
    return gun;
  } catch {
    return null;
  }
}

/** Bütçe aşılırsa sondan başlayarak önce alt adlar, gerekirse satırlar atılır. */
function butceyeSigdir(sonuc: KesifListeSonucu): KesifListeSonucu {
  if (baytBoyu(sonuc) <= KESIF_LISTE_BAYT_BUTCESI) return sonuc;
  const alanlar = [...sonuc.alanlar];
  const boylar = alanlar.map(baytBoyu);
  let toplam = baytBoyu({ ...sonuc, alanlar: [], kirpildi: true }) + boylar.reduce((t, b) => t + b + 1, 0);
  for (let i = alanlar.length - 1; i >= 0 && toplam > KESIF_LISTE_BAYT_BUTCESI; i -= 1) {
    const a = alanlar[i];
    if (a === undefined || a.adresler.length <= 1) continue;
    const kisa = { ...a, adresler: a.adresler.slice(0, 1) };
    const boy = baytBoyu(kisa);
    toplam += boy - (boylar[i] ?? 0);
    alanlar[i] = kisa;
    boylar[i] = boy;
  }
  while (alanlar.length > 0 && toplam > KESIF_LISTE_BAYT_BUTCESI) {
    alanlar.pop();
    toplam -= (boylar.pop() ?? 0) + 1;
  }
  return { ...sonuc, alanlar, kirpildi: true };
}

function jsonListe(ham: string | undefined): string[] {
  if (ham === undefined) return [];
  try {
    return DizgeListesi.parse(JSON.parse(ham)).slice(0, 16);
  } catch {
    return [];
  }
}

function adresCoz(fqdn: string, d: DnsSatiri | null): KesifAdres {
  if (d === null) return { fqdn, a: [], aaaa: [], cname: null, ipGrubu: null, durum: 'bekliyor', gozlemAt: null };
  return {
    fqdn, a: jsonListe(d.a_json), aaaa: jsonListe(d.aaaa_json), cname: d.cname, ipGrubu: d.ip_grubu, durum: d.durum,
    gozlemAt: d.gozlem_at,
  };
}

function sirala(x: KesifAlani, y: KesifAlani): number {
  const u = UYARI_SIRASI[x.uyari] - UYARI_SIRASI[y.uyari];
  if (u !== 0) return u;
  const kx = x.sicil.kalanGun ?? Number.POSITIVE_INFINITY;
  const ky = y.sicil.kalanGun ?? Number.POSITIVE_INFINITY;
  if (kx !== ky) return kx < ky ? -1 : 1;
  return x.alan < y.alan ? -1 : x.alan > y.alan ? 1 : 0;
}

export interface KesifServisSecenekleri {
  db: Db;
  /** Otomatik kaynaklar (ağsız okunur); elle liste depodan eklenir. */
  kaynak: () => Omit<AdayGirdisi, 'elle'>;
  /** İlk destekleyen kullanılır (RDAP, sonra `.tr` whois). */
  sicilToplayicilar: readonly SicilToplayici[];
  /** Alan tarandıktan sonra önceki ↔ yeni anlık (Onay kutusu fark kartları); hatası taramayı bozmaz. */
  gozlemSonrasi?: (aday: KesifAdayi, onceki: KesifAnligi, yeni: KesifAnligi) => void;
  dns: Pick<DnsToplayici, 'topla'>;
  yazici?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
  /** Arka plan işini kapanışta beklenen kümeye bağlar (SurenIsler.izle). */
  arkaPlan?: (is: () => Promise<void>) => Promise<void>;
  /** Kapanış iptali. */
  sinyal?: AbortSignal;
}

export class KesifServisi {
  readonly depo: KesifDepo;
  readonly #sec: KesifServisSecenekleri;
  readonly #saat: () => number;
  readonly #arkaPlan: (is: () => Promise<void>) => Promise<void>;
  /** Bellekteki Retry-After (sn); host yeniden açılınca hata geri çekilmesine düşer. */
  readonly #bekleme = new Map<string, number>();
  readonly #bekleyen = new Set<string>();
  #suren: Promise<void> | null = null;
  #observedAt: number | null = null;

  constructor(sec: KesifServisSecenekleri) {
    this.#sec = sec;
    this.depo = new KesifDepo(sec.db);
    this.#saat = sec.saat ?? Date.now;
    this.#arkaPlan = sec.arkaPlan ?? ((is) => is());
  }

  get taraniyor(): boolean {
    return this.#suren !== null;
  }

  /** Süren tarama (test ve kapanış); yoksa null. */
  get suren(): Promise<void> | null {
    return this.#suren;
  }

  adaylar(): KesifAdayi[] {
    return adaylariTopla({ ...this.#sec.kaynak(), elle: this.depo.elleListe() });
  }

  liste(p: KesifListeParams = {}): KesifListeSonucu {
    const simdi = this.#saat();
    const bugun = istanbulGunu(simdi);
    const elle = new Set(this.depo.elleListe());
    const alanlar = this.adaylar()
      .filter((a) => p.kurumId === undefined || a.kurumIdler.length === 0 || a.kurumIdler.includes(p.kurumId))
      .map((a) => this.#satir(a, elle.has(a.alan), simdi, bugun))
      .sort(sirala);
    return butceyeSigdir({
      gizli: false, observedAt: this.#observedAt ?? this.depo.sonGozlemAt(), taraniyor: this.taraniyor,
      uyariEsigiGun: KESIF_UYARI_ESIGI_GUN, bootstrapTarihi: RDAP_BOOTSTRAP_TARIHI, alanlar,
    });
  }

  /** Beklemez: taramayı arka planda başlatır. `alan` verilirse yalnız o. */
  tara(p: KesifTaraParams = {}): KesifTaraSonucu {
    const adaylar = this.adaylar();
    const secili = p.alan === undefined ? adaylar : adaylar.filter((a) => a.alan === p.alan);
    if (p.alan !== undefined && secili.length === 0) throw new KesifHatasi('alan_yok');
    if (secili.length === 0 || this.#suren !== null) return { baslatildi: false, alanSayisi: secili.length };
    this.#baslat(secili);
    return { baslatildi: true, alanSayisi: secili.length };
  }

  /** Yalnız SQL ile vadesi gelen alanlar; aday yoksa boş (ağ yok). */
  vadesiGelenler(simdi = this.#saat()): KesifAdayi[] {
    return this.adaylar().filter((a) => vadesiGeldi(this.#taramaDurumu(a.alan), simdi));
  }

  /** Arka plan tiki: vadesi gelen varsa tarama başlatır; başladıysa true. */
  tik(simdi = this.#saat()): boolean {
    if (this.#suren !== null || this.#sec.sinyal?.aborted === true) return false;
    const alanlar = this.vadesiGelenler(simdi);
    if (alanlar.length === 0) return false;
    this.#baslat(alanlar);
    return true;
  }

  alanEkle(p: KesifAlanEkleParams): KesifAlanYazimSonucu {
    const fqdn = alanAdiNormalize(p.alan);
    const alan = fqdn === null ? null : kayitliAlan(fqdn);
    if (alan === null) throw new KesifHatasi('gecersiz_alan');
    if (this.depo.elleVar(alan)) throw new KesifHatasi('alan_var');
    if (this.depo.elleSayisi() >= KESIF_ELLE_AZAMI) throw new KesifHatasi('alan_siniri');
    this.depo.elleEkle(alan, this.#saat());
    this.#olayYayinla();
    const aday = this.adaylar().find((a) => a.alan === alan);
    if (aday !== undefined) {
      if (this.#suren === null) this.#baslat([aday]);
      else this.#bekleyen.add(alan);
    }
    return { alan };
  }

  /** Yalnız elle satırını siler; otomatik kaynaktan da geliyorsa satır görünmeye devam eder. */
  alanSil(p: KesifAlanSilParams): KesifAlanYazimSonucu {
    if (!this.depo.elleSil(p.alan)) throw new KesifHatasi('alan_yok');
    this.#bekleyen.delete(p.alan);
    this.#olayYayinla();
    return { alan: p.alan };
  }

  #toplayici(alan: string): SicilToplayici | undefined {
    return this.#sec.sicilToplayicilar.find((t) => t.destekler(alan));
  }

  #taramaDurumu(alan: string): TaramaDurumu {
    if (this.#toplayici(alan) === undefined) {
      return {
        sonDenemeAt: this.depo.dnsSon(alan)?.gozlem_at ?? null, desteklenmiyor: true, sonDurum: null, kalanGun: null,
        ardisikHata: 0, hataKodu: null, bekleSn: null,
      };
    }
    const ozet = this.depo.sicilOzeti(alan);
    const bugun = istanbulGunu(this.#saat());
    const bitisGun = bitisGunu(ozet.dogrulanmis?.bitis ?? null, bugun);
    const hata = KesifAgHataKoduSemasi.safeParse(ozet.son?.hata_kodu);
    return {
      sonDenemeAt: ozet.son?.gozlem_at ?? null, desteklenmiyor: false, sonDurum: ozet.son?.durum ?? null,
      kalanGun: bitisGun === null ? null : gunFarki(bitisGun, bugun),
      ardisikHata: ozet.ardisikHata, hataKodu: hata.success ? hata.data : null, bekleSn: this.#bekleme.get(alan) ?? null,
    };
  }

  #satir(aday: KesifAdayi, elle: boolean, simdi: number, bugun: string): KesifAlani {
    const ozet = this.depo.sicilOzeti(aday.alan);
    const dg = ozet.dogrulanmis;
    const durum: KesifSicilDurumu = this.#toplayici(aday.alan) === undefined ? 'desteklenmiyor'
      : ozet.son === null ? 'bekliyor' : ozet.son.durum;
    const bitisGun = bitisGunu(dg?.bitis ?? null, bugun);
    const bitis = bitisGun === null ? null : (dg?.bitis ?? null);
    const kalanGun = bitisGun === null ? null : gunFarki(bitisGun, bugun);
    const hata = ozet.son?.durum === 'hata' ? KesifAgHataKoduSemasi.safeParse(ozet.son.hata_kodu) : null;
    const sicil: KesifSicil = {
      durum, kaynak: ozet.son?.kaynak ?? null, bitis, bitisGun, kalanGun,
      kayitSirketi: dg?.kayit_sirketi ?? (ozet.son?.durum === 'tamam' ? ozet.son.kayit_sirketi : null),
      dogrulamaAt: dg?.gozlem_at ?? null, sonDenemeAt: ozet.son?.gozlem_at ?? null,
      hata: hata?.success === true ? hata.data : null,
      bayat: dg !== null && simdi - dg.gozlem_at > KESIF_BAYAT_GUN * GUN_MS,
    };
    const kok = this.depo.dnsSon(aday.alan);
    return {
      alan: aday.alan, kaynaklar: aday.kaynaklar, elle, kurumIdler: aday.kurumIdler, sicil, uyari: uyariBelirle(kalanGun),
      ns: jsonListe(kok?.ns_json), mx: jsonListe(kok?.mx_json),
      adresler: aday.fqdnler.map((f) => adresCoz(f, f === aday.alan ? kok : this.depo.dnsSon(f))),
      // KM 07: kayıt farkı kartı (showcase ↔ sicil) bu değerden üretilir.
      kayitBitisGun: aday.kayitBitisGun,
      kayitFarkiGun: bitisGun === null || aday.kayitBitisGun === null ? null : gunFarki(bitisGun, aday.kayitBitisGun),
    };
  }

  #baslat(adaylar: readonly KesifAdayi[]): void {
    const is = this.#arkaPlan(() => this.#taramaYap(adaylar))
      .catch(() => undefined)
      .finally(() => {
        if (this.#suren === is) this.#suren = null;
        this.#bekleyeniBaslat();
      });
    this.#suren = is;
  }

  #bekleyeniBaslat(): void {
    if (this.#bekleyen.size === 0 || this.#suren !== null || this.#sec.sinyal?.aborted === true) return;
    const sira = new Set(this.#bekleyen);
    this.#bekleyen.clear();
    const adaylar = this.adaylar().filter((a) => sira.has(a.alan));
    if (adaylar.length > 0) this.#baslat(adaylar);
  }

  async #taramaYap(adaylar: readonly KesifAdayi[]): Promise<void> {
    const sinyal = this.#sec.sinyal;
    for (const aday of adaylar) {
      if (sinyal?.aborted === true) break;
      try {
        await this.#alanTara(aday, sinyal);
      } catch {
        // Bir alan patlarsa diğerleri sürer; sonraki tik yeniden dener.
      }
    }
    if (sinyal?.aborted === true) return;
    this.#observedAt = this.#saat();
    this.#olayYayinla();
  }

  async #alanTara(aday: KesifAdayi, sinyal: AbortSignal | undefined): Promise<void> {
    // Bekleme sonrası tazelenen okuma (TS daraltması await'i görmez).
    const iptal = (): boolean => sinyal?.aborted === true;
    const toplayici = this.#toplayici(aday.alan);
    // Taban: son başarıyla karşılaştırılan gözlem (kesilen kart üretimi sonraki taramada yeniden oynar).
    const geri = this.#sec.gozlemSonrasi;
    const onceki = this.depo.anlik(aday.alan, aday.fqdnler, this.depo.tabanOku(aday.alan) ?? undefined);
    if (toplayici !== undefined) {
      const g = await toplayici.topla(aday.alan, sinyal);
      if (iptal()) return;
      this.depo.sicilYaz(aday.alan, g, this.#saat(), toplayici.kaynak);
      if (g.hata === 'hiz_siniri' && g.bekleSn !== undefined) this.#bekleme.set(aday.alan, g.bekleSn);
      else this.#bekleme.delete(aday.alan);
    }
    for (const fqdn of aday.fqdnler) {
      if (iptal()) return;
      const g = await this.#sec.dns.topla(fqdn, fqdn === aday.alan, sinyal);
      // Kapanış beklerken geldiyse kapanmış DB'ye yazılmaz.
      if (iptal()) return;
      this.depo.dnsYaz(aday.alan, g, this.#saat());
    }
    if (geri === undefined) return;
    const sonId = this.depo.sonGozlemId();
    try {
      geri(aday, onceki, this.depo.anlik(aday.alan, aday.fqdnler, sonId));
      this.depo.tabanYaz(aday.alan, sonId, this.#saat());
    } catch {
      // Kart üretimi taramayı bozmaz; taban ilerlemediği için sonraki tarama aynı farkı yeniden karşılaştırır.
    }
  }

  #olayYayinla(): void {
    const yazici = this.#sec.yazici;
    if (yazici === undefined) return;
    try {
      const { alanlar } = this.liste();
      // Olay yükünde alan adı yok (kayıt modu / gizlilik); yalnız sayılar.
      const olay: Olay = {
        type: 'kesif.guncellendi', ts: this.#saat(), alanSayisi: alanlar.length,
        uyariSayisi: alanlar.filter((a) => a.uyari === 'gecti' || a.uyari === 'yaklasiyor').length,
        hataSayisi: alanlar.filter((a) => a.sicil.durum === 'hata').length,
      };
      yazici.yaz(olay);
    } catch {
      // Olay yazılamazsa ekran sonraki açılışta yine günceldir.
    }
  }
}
