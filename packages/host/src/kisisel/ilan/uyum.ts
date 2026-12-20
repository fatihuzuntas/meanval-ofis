// İlan uyumu (saf): kaynak denetimi, tekilleştirme, ölçüt puanı ve tek ilana bağlı "Başlayalım mı?" onayı.
// Ağ, model, gerçek CV ya da başvuru gönderimi yok; prova bellekte yürür. `kisisel.ilan.etkin` false kalır.
import { createHash } from 'node:crypto';

export type IlanKaynagi = 'kariyer_net' | 'kariyer_kapisi' | 'iskur' | 'linkedin' | 'sirket';

/** Kullanıcının açıkça seçtiği şirket kariyer adresi. `yolOneki` verilirse yalnız o yol altı geçer. */
export interface SirketKaynagi {
  id: string;
  anaMakine: string;
  yolOneki?: string;
}

interface HazirKaynak {
  kaynak: Exclude<IlanKaynagi, 'sirket'>;
  /** Tam eşleşme ya da `.` sınırlı alt alan adı. */
  anaMakineler: readonly string[];
}

const HAZIR_KAYNAKLAR: readonly HazirKaynak[] = [
  { kaynak: 'kariyer_net', anaMakineler: ['kariyer.net'] },
  { kaynak: 'kariyer_kapisi', anaMakineler: ['kariyerkapisi.cbiko.gov.tr', 'isealimkariyerkapisi.cbiko.gov.tr'] },
  { kaynak: 'iskur', anaMakineler: ['iskur.gov.tr'] },
  // 4 Ara 2026, kullanıcı: LinkedIn serbest; diğer hazır kaynaklar gibi alan adının tamamı.
  { kaynak: 'linkedin', anaMakineler: ['linkedin.com'] },
];

// Tekilleştirmede anlam taşımayan izleme parametreleri.
const IZLEME_PARAMETRELERI = new Set(['fbclid', 'gclid', 'msclkid', 'ref', 'yclid']);

export type IlanHataKodu = 'onizleme_degisti';

const MESAJLAR: Readonly<Record<IlanHataKodu, string>> = {
  onizleme_degisti: 'Önizleme değişti; yeniden sor',
};

export class IlanHatasi extends Error {
  constructor(readonly kod: IlanHataKodu) {
    super(MESAJLAR[kod]);
    this.name = 'IlanHatasi';
  }
}

export type KaynakRedNedeni = 'gecersiz_url' | 'https_degil' | 'kimlik_bilgisi' | 'izinsiz_kaynak' | 'yol_kapsam_disi';

export type KaynakSonucu =
  | { gecerli: true; kaynak: IlanKaynagi; sirketId: string | null; url: string }
  | { gecerli: false; neden: KaynakRedNedeni };

const anaMakineUyar = (anaMakine: string, izinli: string): boolean =>
  anaMakine === izinli || anaMakine.endsWith(`.${izinli}`);

/** Yol öneki segment sınırında karşılaştırılır: `/kariyer` `/kariyer-sahte`yi kapsamaz. */
export function yolKapsar(yol: string, onek: string): boolean {
  const o = onek.replace(/\/+$/, '');
  if (o === '') return true;
  return yol === o || yol.startsWith(`${o}/`);
}

/** Kalkanın sorusuz gezinme izni; `yolOneki` varsa yalnız o yol altı. */
export interface IlanGezinmeKaynagi {
  anaMakine: string;
  altAlan: boolean;
  yolOneki?: string;
}

/**
 * İş taraması kalkanının sorusuz gezinme listesi: seçili hazır kaynaklar alt alan adlarıyla, şirket adresi
 * yalnız tam ana makine (`www.` dahil) ve yol önekiyle, `kaynakDenetle` ile aynı kural.
 */
export function ilanGezinmeAnaMakineleri(
  kaynaklar: readonly IlanKaynagi[], sirketler: readonly SirketKaynagi[],
): IlanGezinmeKaynagi[] {
  const hazir = HAZIR_KAYNAKLAR.filter(k => kaynaklar.includes(k.kaynak))
    .flatMap(k => k.anaMakineler.map(anaMakine => ({ anaMakine, altAlan: true })));
  const sirket: IlanGezinmeKaynagi[] = sirketler.map(s => ({
    anaMakine: s.anaMakine.toLowerCase(), altAlan: false, ...(s.yolOneki === undefined ? {} : { yolOneki: s.yolOneki }),
  }));
  return [...hazir, ...sirket];
}

/** Karşılaştırma için kararlı URL: küçük ana makine (sonda `.` yok), parçasız, izleme parametresiz, sıralı sorgu, sonda `/` yok. */
export function urlNormallestir(u: URL): string {
  const parametreler = [...u.searchParams.entries()]
    .filter(([k]) => !k.toLowerCase().startsWith('utm_') && !IZLEME_PARAMETRELERI.has(k.toLowerCase()))
    .sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)));
  const sorgu = new URLSearchParams(parametreler).toString();
  const yol = u.pathname.replace(/\/+$/, '');
  const anaMakine = u.hostname.toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  return `https://${anaMakine}${u.port === '' ? '' : `:${u.port}`}${yol}${sorgu === '' ? '' : `?${sorgu}`}`;
}

export function kaynakDenetle(adres: string, sirketler: readonly SirketKaynagi[] = []): KaynakSonucu {
  let u: URL;
  try {
    u = new URL(adres.trim());
  } catch {
    return { gecerli: false, neden: 'gecersiz_url' };
  }
  if (u.protocol !== 'https:') return { gecerli: false, neden: 'https_degil' };
  if (u.username !== '' || u.password !== '') return { gecerli: false, neden: 'kimlik_bilgisi' };
  // Kalkan portlu adrese gezinmeyi sorar; içe alınan bağlantı da yalnız varsayılan https portunda olur.
  if (u.port !== '') return { gecerli: false, neden: 'izinsiz_kaynak' };
  const anaMakine = u.hostname.toLowerCase().replace(/\.+$/, '');
  const url = urlNormallestir(u);
  for (const k of HAZIR_KAYNAKLAR) {
    if (k.anaMakineler.some(izinli => anaMakineUyar(anaMakine, izinli))) {
      return { gecerli: true, kaynak: k.kaynak, sirketId: null, url };
    }
  }
  // Şirket adresi yalnız tam ana makineyle (www. dahil) eşleşir; alt alan adı ayrı seçim ister.
  let yolDisi = false;
  for (const s of sirketler) {
    const izinli = s.anaMakine.toLowerCase();
    if (anaMakine !== izinli && anaMakine !== `www.${izinli}`) continue;
    if (s.yolOneki === undefined || yolKapsar(u.pathname, s.yolOneki)) {
      return { gecerli: true, kaynak: 'sirket', sirketId: s.id, url };
    }
    yolDisi = true;
  }
  return { gecerli: false, neden: yolDisi ? 'yol_kapsam_disi' : 'izinsiz_kaynak' };
}

/** Sentetik ya da toplanmış ham ilan. */
export interface HamIlan {
  url: string;
  ilanId?: string;
  baslik: string;
  aciklama: string;
  etiketler?: readonly string[];
}

export interface IlanKaydi extends HamIlan {
  anahtar: string;
  kaynak: IlanKaynagi;
  sirketId: string | null;
  normalUrl: string;
}

/** Kaynak + ilan kimliği; kimlik yoksa normalleştirilmiş URL. */
export function ilanAnahtari(kaynak: IlanKaynagi, sirketId: string | null, ilanId: string | undefined, normalUrl: string): string {
  const k = sirketId === null ? kaynak : `${kaynak}/${sirketId}`;
  const id = ilanId?.trim() ?? '';
  return id === '' ? `${k}|url|${normalUrl}` : `${k}|id|${id}`;
}

export interface TekillestirmeSonucu {
  ilanlar: IlanKaydi[];
  reddedilen: { url: string; neden: KaynakRedNedeni }[];
  yinelenen: number;
}

/** İlk görülen kazanır; sıra korunur. */
export function ilanlariTekillestir(hamlar: readonly HamIlan[], sirketler: readonly SirketKaynagi[] = []): TekillestirmeSonucu {
  const gorulen = new Set<string>();
  const sonuc: TekillestirmeSonucu = { ilanlar: [], reddedilen: [], yinelenen: 0 };
  for (const h of hamlar) {
    const d = kaynakDenetle(h.url, sirketler);
    if (!d.gecerli) {
      sonuc.reddedilen.push({ url: h.url, neden: d.neden });
      continue;
    }
    const anahtar = ilanAnahtari(d.kaynak, d.sirketId, h.ilanId, d.url);
    if (gorulen.has(anahtar)) {
      sonuc.yinelenen += 1;
      continue;
    }
    gorulen.add(anahtar);
    sonuc.ilanlar.push({ ...h, anahtar, kaynak: d.kaynak, sirketId: d.sirketId, normalUrl: d.url });
  }
  return sonuc;
}

export interface UyumSonucu {
  /** 0–100, eşleşen ölçüt oranı. Ölçüt yoksa 0. */
  puan: number;
  eslesen: string[];
  eksik: string[];
  olcutYok: boolean;
}

const kucult = (s: string): string => s.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();

/** Ölçüt harf/rakam sınırında geçer: 'Java' 'JavaScript'i, 'Go' 'Google'ı tutmaz; 'C++' gibi semboller korunur. */
function sinirdaGecer(metin: string, olcut: string): boolean {
  const kacis = olcut.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${kacis}(?![\\p{L}\\p{N}])`, 'u').test(metin);
}

/** Ölçüt ilan başlığı, açıklaması ya da etiketlerinde (büyük/küçük harf duyarsız) geçiyorsa eşleşir. */
export function uyumPuani(ilan: Pick<HamIlan, 'baslik' | 'aciklama' | 'etiketler'>, olcutler: readonly string[]): UyumSonucu {
  const metin = kucult([ilan.baslik, ilan.aciklama, ...(ilan.etiketler ?? [])].join(' \n '));
  const tekil = new Map<string, string>();
  for (const o of olcutler) {
    const k = kucult(o);
    if (k !== '' && !tekil.has(k)) tekil.set(k, o.trim());
  }
  if (tekil.size === 0) return { puan: 0, eslesen: [], eksik: [], olcutYok: true };
  const eslesen: string[] = [];
  const eksik: string[] = [];
  for (const [k, ozgun] of tekil) (sinirdaGecer(metin, k) ? eslesen : eksik).push(ozgun);
  const puan = Math.min(100, Math.max(0, Math.round((eslesen.length / tekil.size) * 100)));
  return { puan, eslesen, eksik, olcutYok: false };
}

export const BASLAYALIM_SORUSU = 'Başlayalım mı?';

export interface BaslamaOnizleme {
  anahtar: string;
  soru: typeof BASLAYALIM_SORUSU;
  ozet: { baslik: string; url: string; aciklama: string; etiketler: string[]; puan: number; eksik: string[] };
  onizlemeHash: string;
}

// Eşleşen ölçütler, açıklama ve etiketler (konum, çalışma biçimi) da bağlanır: içerik değişirse eski onay kullanılamaz.
function hashle(ilan: IlanKaydi, uyum: UyumSonucu): string {
  const veri = [ilan.anahtar, ilan.normalUrl, ilan.baslik, ilan.aciklama, ilan.etiketler ?? [], uyum.puan, uyum.eksik, uyum.eslesen];
  return createHash('sha256')
    .update(JSON.stringify(veri), 'utf8')
    .digest('base64url');
}

export type ProvaAdimTuru = 'basla' | 'sayfa_ac' | 'alan_doldur' | 'sifre' | 'captcha';

export interface ProvaAdimi {
  tur: ProvaAdimTuru;
  aciklama: string;
}

/** Bu adımlar insan girdisi ister; prova orada durur ve kullanıcıyı bekler. */
const KULLANICI_ADIMLARI: ReadonlySet<ProvaAdimTuru> = new Set(['sifre', 'captcha']);

export type OnayKarari = 'kabul' | 'ret';

export interface OnaySonucu {
  anahtar: string;
  karar: OnayKarari;
  /** Ret ve tekrar onayda boş; ilk kabulde tek `basla` adımı. */
  baslangic: ProvaAdimi[];
  tekrar: boolean;
}

export interface ProvaSonucu {
  anahtar: string;
  durum: 'reddedildi' | 'tamam' | 'kullanici_bekleniyor' | 'tekrar';
  yapilan: ProvaAdimi[];
  bekleyen: ProvaAdimi | null;
}

/** Bellekte onay defteri: her önizleme hash'i bir kez kullanılır, her ilan en fazla bir kez başlar. */
export function ilanOnayServisiKur() {
  const kullanilan = new Map<string, OnayKarari>();
  const baslayan = new Set<string>();

  function onizle(ilan: IlanKaydi, olcutler: readonly string[]): BaslamaOnizleme {
    const uyum = uyumPuani(ilan, olcutler);
    return {
      anahtar: ilan.anahtar,
      soru: BASLAYALIM_SORUSU,
      ozet: {
        baslik: ilan.baslik, url: ilan.normalUrl, aciklama: ilan.aciklama, etiketler: [...(ilan.etiketler ?? [])],
        puan: uyum.puan, eksik: uyum.eksik,
      },
      onizlemeHash: hashle(ilan, uyum),
    };
  }

  function yanitla(g: { ilan: IlanKaydi; olcutler: readonly string[]; onizlemeHash: string; karar: OnayKarari }): OnaySonucu {
    const { anahtar } = g.ilan;
    // Onay yalnız önizlenen ilana bağlıdır; başka ilan ya da değişmiş özet reddedilir.
    if (hashle(g.ilan, uyumPuani(g.ilan, g.olcutler)) !== g.onizlemeHash) throw new IlanHatasi('onizleme_degisti');
    const onceki = kullanilan.get(g.onizlemeHash);
    if (onceki !== undefined) return { anahtar, karar: onceki, baslangic: [], tekrar: true };
    kullanilan.set(g.onizlemeHash, g.karar);
    if (g.karar === 'ret' || baslayan.has(anahtar)) {
      return { anahtar, karar: g.karar, baslangic: [], tekrar: g.karar === 'kabul' };
    }
    baslayan.add(anahtar);
    return { anahtar, karar: 'kabul', baslangic: [{ tur: 'basla', aciklama: `${g.ilan.baslik} için başvuru provası` }], tekrar: false };
  }

  return { onizle, yanitla };
}

/** Prova: gerçek eylem yok, adımlar yalnız listelenir. Şifre/CAPTCHA adımında durur. */
export function provaYurut(onay: OnaySonucu, plan: readonly ProvaAdimi[]): ProvaSonucu {
  if (onay.karar === 'ret') return { anahtar: onay.anahtar, durum: 'reddedildi', yapilan: [], bekleyen: null };
  // Yinelenen onay ilk provanın sonucunu bilmez; 'tamam' sayılmaz.
  if (onay.tekrar) return { anahtar: onay.anahtar, durum: 'tekrar', yapilan: [], bekleyen: null };
  const yapilan: ProvaAdimi[] = [...onay.baslangic];
  if (yapilan.length === 0) return { anahtar: onay.anahtar, durum: 'tamam', yapilan, bekleyen: null };
  for (const adim of plan) {
    if (adim.tur === 'basla') continue;
    if (KULLANICI_ADIMLARI.has(adim.tur)) return { anahtar: onay.anahtar, durum: 'kullanici_bekleniyor', yapilan, bekleyen: adim };
    yapilan.push(adim);
  }
  return { anahtar: onay.anahtar, durum: 'tamam', yapilan, bekleyen: null };
}
