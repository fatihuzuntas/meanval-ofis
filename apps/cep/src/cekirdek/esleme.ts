// Eşleme akışı (§6): QR parçası → hash'i hemen sil → köken denetimi → anahtar üret → katılım → durum yoklama → SAS.
// Yeni eşleme SAS onaylanıp etkin olana dek ayrı "bekleyen" yuvada durur; mevcut eşleme ve yerel kuyruk korunur.
import {
  EslemeDurumYanitiSemasi,
  EslemeKatilYanitiSemasi,
  eslemeParcasiCoz,
  katilimOlustur,
  kimlikUret,
  kokenDenetle,
  kriptoDestekleniyorMu,
  protokolHatasiMi,
  ROLE_YOLLARI,
  sasHesapla,
  type EslemeQr,
} from '@ofis/mobil-protokol';
import { cihazAnahtarlariUret } from './anahtarlar.js';
import type { CepDepo, EslemeBilgisi } from './depo.js';
import { RoleHttp, roleHatasiMi, type FetchFn } from './roleIstemci.js';

export type EslemeHataKodu =
  | 'gecersiz_baglanti'
  | 'koken_uyusmuyor'
  | 'kripto_desteklenmiyor'
  | 'esleme_suresi_doldu'
  | 'esleme_kullanildi'
  | 'esleme_yok'
  | 'esleme_reddedildi'
  | 'hiz_siniri'
  | 'ag_hatasi'
  | 'yetkisiz';

export class EslemeHatasi extends Error {
  constructor(readonly kod: EslemeHataKodu) {
    super(kod);
    this.name = 'EslemeHatasi';
  }
}

export const ESLEME_HATA_METNI: Readonly<Record<EslemeHataKodu, string>> = {
  gecersiz_baglanti: 'Eşleme bağlantısı okunamadı. Masaüstünde yeni bir QR oluştur.',
  koken_uyusmuyor: 'Bu QR başka bir sunucu için. Bağlantıyı QR’daki adresten aç.',
  kripto_desteklenmiyor: 'Bu tarayıcı gerekli şifrelemeyi desteklemiyor. Güncel Chrome kullan.',
  esleme_suresi_doldu: 'Eşleme süresi doldu (5 dk). Masaüstünde yeniden başlat.',
  esleme_kullanildi: 'Bu QR zaten kullanıldı. Masaüstünde yeni bir QR oluştur.',
  esleme_yok: 'Eşleme bulunamadı. Mac yeniden başlamış olabilir; yeni QR oluştur.',
  esleme_reddedildi: 'Eşleme masaüstünde reddedildi.',
  hiz_siniri: 'Çok fazla deneme. Bir dakika sonra yeniden dene.',
  ag_hatasi: 'Röleye ulaşılamadı. Bağlantını denetle.',
  yetkisiz: 'Röle bu Mac’i tanımıyor (ROLE_MAC_ANAHTARI).',
};

export type Konum = { hash: string; origin: string; pathname: string; search: string };
export type Gecmis = { replaceState(veri: unknown, baslik: string, url: string): void };

/**
 * Adres parçasındaki eşleme yükünü okur ve parçayı HEMEN siler (kod geçmişte kalmasın).
 * Parça yoksa null; bozuk ya da köken uyuşmazsa EslemeHatasi.
 */
export function eslemeParcasiniAl(konum: Konum, gecmis: Gecmis): EslemeQr | null {
  if (!konum.hash.startsWith('#e=')) return null;
  const parca = konum.hash;
  gecmis.replaceState(null, '', konum.pathname + konum.search);
  let qr: EslemeQr;
  try {
    qr = eslemeParcasiCoz(parca);
  } catch {
    throw new EslemeHatasi('gecersiz_baglanti');
  }
  try {
    kokenDenetle(qr.r, konum.origin);
  } catch (h) {
    if (protokolHatasiMi(h, 'koken_uyusmuyor')) throw new EslemeHatasi('koken_uyusmuyor');
    throw h;
  }
  return qr;
}

export type EslemeBagimliliklari = {
  depo: CepDepo;
  fetch: FetchFn;
  saat: () => number;
  /** Röle kökü: üretimde sayfa kökeni (QR'daki r ile aynı). */
  kok: string;
  kriptoDenetle?: () => Promise<boolean>;
};

export type BaslamisEsleme = { bilgi: EslemeBilgisi; sas: string };

function roleKodu(h: unknown): EslemeHataKodu {
  if (!roleHatasiMi(h)) return 'ag_hatasi';
  switch (h.kod) {
    case 'esleme_suresi_doldu':
    case 'esleme_kullanildi':
    case 'esleme_yok':
    case 'hiz_siniri':
    case 'yetkisiz':
      return h.kod;
    default:
      return 'ag_hatasi';
  }
}

/** Bekleyen eşlemenin anahtarıyla imzalayan istemci (durum yoklaması yeni cihaz kimliğiyle yapılır). */
function http(d: EslemeBagimliliklari): RoleHttp {
  return new RoleHttp(d.kok, d.fetch, d.saat, async () => {
    const b = await d.depo.bekleyenEslemeAl();
    return b === null ? null : { cihazId: b.bilgi.cihazId, edGizli: b.anahtarlar.e.gizli };
  });
}

/** Bu kodlarla yoklama biterse bekleyen eşleme silinir (eski eşleme yerinde kalır). */
const KESIN_HATALAR: ReadonlySet<EslemeHataKodu> = new Set([
  'esleme_reddedildi',
  'esleme_suresi_doldu',
  'esleme_kullanildi',
  'esleme_yok',
  'yetkisiz',
]);

/** Anahtar üretir, katılımı gönderir, bekleyen eşlemeyi (ayrı yuvaya) kaydeder ve SAS'ı döner. */
export async function eslemeBaslat(qr: EslemeQr, d: EslemeBagimliliklari): Promise<BaslamisEsleme> {
  if (!(await (d.kriptoDenetle ?? kriptoDestekleniyorMu)())) throw new EslemeHatasi('kripto_desteklenmiyor');
  const anahtarlar = await cihazAnahtarlariUret();
  const cihazId = kimlikUret();
  const katilim = await katilimOlustur({
    qr,
    cihazId,
    telX: anahtarlar.x.acik,
    telE: anahtarlar.e.acik,
    telEdGizli: anahtarlar.e.gizli,
    zaman: d.saat(),
  });
  try {
    await http(d).json('POST', ROLE_YOLLARI.eslemeKatil, EslemeKatilYanitiSemasi, { govde: katilim, imzali: false });
  } catch (h) {
    throw new EslemeHatasi(roleKodu(h));
  }
  const bilgi: EslemeBilgisi = {
    cihazId,
    eslemeId: qr.e,
    macX: qr.x,
    macE: qr.s,
    roleUrl: qr.r,
    durum: 'bekliyor',
    eslendi: d.saat(),
  };
  // Mevcut eşleme ve yerel veri SAS onayına dek dokunulmaz; yalnız etkin olunca eslemeyeGec ile değişir.
  await d.depo.bekleyenEslemeYaz({ anahtarlar, bilgi });
  const sas = await sasHesapla({ macX: qr.x, macE: qr.s, telX: anahtarlar.x.acik, telE: anahtarlar.e.acik, eslemeId: qr.e });
  return { bilgi, sas };
}

/** Kayıtlı bekleyen eşleme için SAS'ı yeniden hesaplar (sayfa yenilenirse). */
export async function kayitliSas(depo: CepDepo): Promise<string | null> {
  const b = await depo.bekleyenEslemeAl();
  if (b === null) return null;
  const { anahtarlar: a, bilgi: e } = b;
  return sasHesapla({ macX: e.macX, macE: e.macE, telX: a.x.acik, telE: a.e.acik, eslemeId: e.eslemeId });
}

export type YoklamaSecenekleri = {
  aralikMs?: number;
  bekle?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
};

/**
 * `GET /v1/esleme/durum` 2 sn'de bir; 'etkin' olunca bekleyen eşlemeye geçer (eski veri o an silinir).
 * Ret, süre dolumu ve benzeri kesin sonuçta yalnız bekleyen yuva silinir.
 */
export async function eslemeYokla(d: EslemeBagimliliklari, s: YoklamaSecenekleri = {}): Promise<EslemeBilgisi> {
  try {
    return await yoklaDongusu(d, s);
  } catch (h) {
    if (h instanceof EslemeHatasi && KESIN_HATALAR.has(h.kod)) await d.depo.bekleyenEslemeSil();
    throw h;
  }
}

async function yoklaDongusu(d: EslemeBagimliliklari, s: YoklamaSecenekleri): Promise<EslemeBilgisi> {
  const bekle = s.bekle ?? ((ms: number) => new Promise<void>((coz) => setTimeout(coz, ms)));
  const istemci = http(d);
  for (;;) {
    if (s.signal?.aborted === true) throw new DOMException('iptal', 'AbortError');
    const bekleyen = await d.depo.bekleyenEslemeAl();
    if (bekleyen === null) {
      const mevcut = await d.depo.eslemeAl();
      if (mevcut?.durum === 'etkin') return mevcut;
      throw new EslemeHatasi('esleme_yok');
    }
    const bilgi = bekleyen.bilgi;
    let durum: 'bekliyor' | 'etkin' | 'reddedildi' | 'suresi_doldu' | null = null;
    try {
      const yol = `${ROLE_YOLLARI.eslemeDurum}?eslemeId=${encodeURIComponent(bilgi.eslemeId)}`;
      durum = (await istemci.json('GET', yol, EslemeDurumYanitiSemasi)).durum;
    } catch (h) {
      if (roleHatasiMi(h) && h.kod !== 'ag_hatasi' && h.kod !== 'ic_hata' && h.kod !== 'tekrar') {
        throw new EslemeHatasi(h.kod === 'cihaz_iptal' ? 'esleme_reddedildi' : roleKodu(h));
      }
    }
    if (durum === 'etkin') {
      const etkin: EslemeBilgisi = { ...bilgi, durum: 'etkin', eslendi: d.saat() };
      await d.depo.eslemeyeGec({ anahtarlar: bekleyen.anahtarlar, bilgi: etkin });
      return etkin;
    }
    if (durum === 'reddedildi') throw new EslemeHatasi('esleme_reddedildi');
    if (durum === 'suresi_doldu') throw new EslemeHatasi('esleme_suresi_doldu');
    await bekle(s.aralikMs ?? 2000);
  }
}
