// Yapılandırma katmanı (plan §5.4): onaylı kaynak → OfisYamlBagi, dosya izleyici (debounce) ve
// config.yenidenYukle / config.kalkanOnayla RPC'leri. İzleyici yalnız ConfigYukleyici ile kurulur.
import { watch, type FSWatcher } from 'node:fs';
import { basename, dirname } from 'node:path';
import { redact, type OfisYaml } from '@ofis/contracts';
import { z } from 'zod';
import type { ConfigYazici } from '../config/yazici.js';
import { ConfigYukleyici, type YuklemeSonucu } from '../config/yukleyici.js';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import type { OfisYollari } from '../yollar.js';

/** Host'un okuduğu onaylı yapılandırma yüzü (ConfigYukleyici bunu sağlar). */
export interface YapilandirmaKaynagi {
  etkinYapilandirma(): OfisYaml | null;
}

export const CONFIG_DEBOUNCE_MS = 300;

/** Yazım yolları (kurum eşleme, intake proje kaydı) için bağ; onaysız kaynakta yazım fail-closed. */
export function ofisYamlBagiKur(kaynak: YapilandirmaKaynagi | null, yollar: OfisYollari, yazici: ConfigYazici): OfisYamlBagi {
  const yukleyici = kaynak instanceof ConfigYukleyici ? kaynak : null;
  return {
    dosyaYolu: yollar.ofisYaml,
    yazici,
    etkinYapilandirma: () => kaynak?.etkinYapilandirma() ?? null,
    onayliOzetAl: () => yukleyici?.onayliOzetDegeri() ?? null,
  };
}

/** ofis.yaml dizinini izler; olay sağanağını tek yeniden yüklemeye indirir. Durdurucu döndürür. */
export function configIzleyiciBaslat(
  yukleyici: ConfigYukleyici,
  dosyaYolu: string,
  log: (satir: string) => void,
  /** `gecerlilikDegisti`: dosya geçerliden geçersize (ya da tersi) döndü; son geçerli korunsa da arayüz uyarılmalı. */
  degisince: (gecerlilikDegisti: boolean) => void,
  debounceMs = CONFIG_DEBOUNCE_MS,
): () => void {
  const ad = basename(dosyaYolu);
  let sonGecersiz = false;
  let zamanlayici: NodeJS.Timeout | null = null;
  let izleyici: FSWatcher;
  try {
    // Atomik yeniden adlandırmayla değişen dosyayı kaçırmamak için dizin izlenir.
    izleyici = watch(dirname(dosyaYolu), { persistent: false }, (_tur, dosya) => {
      if (dosya !== null && dosya !== ad) return;
      if (zamanlayici !== null) clearTimeout(zamanlayici);
      zamanlayici = setTimeout(() => {
        zamanlayici = null;
        yukleyici.yukle('izleyici').then((sonuc) => {
          const satir = hataGunlukSatiri(sonuc);
          if (satir !== null) log(satir);
          const gecersiz = satir !== null;
          const gecis = gecersiz !== sonGecersiz;
          sonGecersiz = gecersiz;
          degisince(gecis);
        }, () => log('yapılandırma yeniden yüklenemedi'));
      }, debounceMs);
      zamanlayici.unref();
    });
  } catch {
    log('yapılandırma izleyicisi kurulamadı (dizin yok); elle yeniden yükleme kullanılabilir');
    return () => undefined;
  }
  izleyici.on('error', () => log('yapılandırma izleyicisi hata verdi'));
  return () => {
    if (zamanlayici !== null) clearTimeout(zamanlayici);
    izleyici.close();
  };
}

/** Geçersiz ofis.yaml için host günlüğü: satır ve üst bölüm adı (alan kimlikleri günlüğe yazılmaz). */
export function hataGunlukSatiri(sonuc: YuklemeSonucu): string | null {
  if (sonuc.durum !== 'gecersiz' && sonuc.durum !== 'gecersiz_son_korundu') return null;
  const yerler = sonuc.hatalar.slice(0, 5).map((h) => `${h.satir === undefined ? 'satır ?' : `satır ${h.satir}`} (${h.yol.split('.')[0] ?? '$'})`);
  const kip = sonuc.durum === 'gecersiz_son_korundu' ? 'son geçerli yapılandırma korunuyor' : 'yapılandırma yüklenmedi';
  return `ofis.yaml geçersiz, ${kip}: ${sonuc.hatalar.length} hata; ${yerler.join(', ')}`;
}

/** Kartta gösterilen dosya hataları (en çok 20); mesajlar redakte ve kısaltılmış. */
export function dosyaHatalari(sonuc: YuklemeSonucu): { satir: number | null; yol: string; mesaj: string }[] {
  if (sonuc.durum !== 'gecersiz' && sonuc.durum !== 'gecersiz_son_korundu') return [];
  return sonuc.hatalar.slice(0, 20).map((h) => ({
    satir: h.satir ?? null, yol: h.yol.slice(0, 300), mesaj: redact(h.mesaj).slice(0, 300),
  }));
}

const Bos = z.strictObject({});
// Özet 64 hex'tir; çıkış redaksiyonu bunu host.token sanar. Olay günlüğündeki gibi 16'lık gruplara
// ayrılarak taşınır (politika.ts `olayHashi` ile aynı biçim) ve girişte geri birleştirilir.
const OzetBicimi = /^[0-9a-f]{16}(?:-[0-9a-f]{16}){3}$/;
const KalkanParams = z.strictObject({ ozet: z.string().regex(OzetBicimi), karar: z.enum(['kabul', 'ret', 'yeniden']) });
// Onay bandı kartı (D6 yapilandirma.ts:99): onay gerektiren değişikliklerin yolu, türü, açıklaması ve
// (düz metinse) yeni hedefi. Hedef gerçek ad/URL taşıyabilir → kayıt modunda sunum, sırlar redakte.
const DegisiklikSemasi = z.strictObject({
  yol: z.string().max(300), kategori: z.string().max(40), aciklama: z.string().max(300),
  hedef: z.string().max(1000).nullable(),
  /** false → değer kartta kısaltıldı; kabul hostta reddedilir (görülmeyen onaylanmaz, D9). */
  tam: z.boolean(),
});
/** Kartta tam gösterilen değerin üst sınırı (redakte sonrası karakter). */
export const HEDEF_SINIRI = 1000;
/** Kartta gösterilebilen en çok değişiklik; fazlası varsa kabul reddedilir (görülmeyen onaylanmaz, D8). */
export const KART_DEGISIKLIK_SINIRI = 300;
const YenidenYukleSonucu = z.strictObject({
  durum: z.string(),
  ozet: z.string().regex(OzetBicimi).nullable(),
  bekleyenOzet: z.string().regex(OzetBicimi).nullable(),
  /** Diskte reddedilmiş değişiklik varsa özeti; `yeniden` kararıyla yeniden incelemeye açılır. */
  reddedilenOzet: z.string().regex(OzetBicimi).nullable(),
  degisiklikler: z.array(DegisiklikSemasi).max(KART_DEGISIKLIK_SINIRI),
  /** Onay gerektiren değişikliklerin tamamı; `degisiklikler`'den fazlaysa kart kabul edemez. */
  toplam: z.int().nonnegative(),
  /** Diskteki ofis.yaml geçersizse satır/alan/mesaj (son geçerli korunur; arayüz uyarı gösterir). */
  hatalar: z.array(z.strictObject({ satir: z.int().positive().nullable(), yol: z.string().max(300), mesaj: z.string().max(300) })).max(20),
});
const KalkanSonucu = z.strictObject({ uygulandi: z.boolean() });

export function ozetGoster(ozet: string | null | undefined): string | null {
  return ozet != null && /^[0-9a-f]{64}$/.test(ozet) ? ozet.replace(/(.{16})(?=.)/g, '$1-') : null;
}

/**
 * Kartta gösterilen yeni değer (D8, D9 yapilandirma.ts:108): düz metin olduğu gibi; komut dizisi (program +
 * argümanlar) argüman sınırları korunarak JSON dizisi; nesne kararlı JSON. Sırlar redakte. `tam: false`
 * → değer `HEDEF_SINIRI`'nı aşıp kısaltıldı (kabul edilemez). Silinen alan null.
 */
export function hedefGorunumu(deger: unknown): { hedef: string | null; tam: boolean } {
  if (deger === undefined || deger === null) return { hedef: null, tam: true };
  let metin: string;
  if (typeof deger === 'string') metin = deger;
  else if (typeof deger === 'number' || typeof deger === 'boolean') metin = String(deger);
  else {
    try {
      metin = JSON.stringify(deger) ?? '';
    } catch {
      return { hedef: '(gösterilemeyen değer)', tam: false };
    }
  }
  const temiz = redact(metin);
  return temiz.length <= HEDEF_SINIRI ? { hedef: temiz, tam: true } : { hedef: `${temiz.slice(0, HEDEF_SINIRI - 1)}…`, tam: false };
}

/** Geriye uyum: yalnız gösterilen metin. */
export function hedefMetni(deger: unknown): string | null {
  return hedefGorunumu(deger).hedef;
}

function durumOzeti(y: ConfigYukleyici, sonuc: YuklemeSonucu): z.infer<typeof YenidenYukleSonucu> {
  const bekleyen = y.bekleyenOnay();
  const bant = y.bantDurumu();
  const tumu = bekleyen?.onayGerekli ?? [];
  const degisiklikler = tumu.slice(0, KART_DEGISIKLIK_SINIRI).map((d) => ({
    yol: d.yol.join('.').slice(0, 300), kategori: d.kategori, aciklama: d.aciklama.slice(0, 300),
    ...hedefGorunumu(d.sonraki),
  }));
  return {
    durum: sonuc.durum, ozet: ozetGoster(y.etkinOzet()), bekleyenOzet: ozetGoster(bekleyen?.ozet),
    reddedilenOzet: ozetGoster(bant.tur === 'reddedildi' ? bant.ozet : null), degisiklikler,
    toplam: tumu.length, hatalar: dosyaHatalari(sonuc),
  };
}

/** Bekleyen değişikliklerin tamamı kartta eksiksiz gösterilebiliyor mu (sayı ve her değerin tamamı). */
function kartTamMi(y: ConfigYukleyici): boolean {
  const tumu = y.bekleyenOnay()?.onayGerekli ?? [];
  return tumu.length <= KART_DEGISIKLIK_SINIRI && tumu.every((d) => hedefGorunumu(d.sonraki).tam
    && d.yol.join('.').length <= 300 && d.aciklama.length <= 300);
}

/**
 * config.* RPC'leri; yükleyici yoksa (test kaynağı) `config_yok` döner. Değişimde `degisince` çağrılır.
 * Kabul (D9 yapilandirma.ts:146) hostta denetlenir: kayıt modu açıkken ya da kart, kayıt modu kapalıyken
 * şimdiki mod revizyonunda gösterilmediyse reddedilir (kartı açan istemci modu bilmiyor olabilir).
 */
export function configMetotlariKaydet(
  sunucu: IpcSunucusu, yukleyici: ConfigYukleyici | null, degisince: () => void,
): void {
  const gerekli = (): ConfigYukleyici => {
    if (yukleyici === null) throw new IpcHatasi('config_yok', 'Yapılandırma yükleyicisi bağlı değil');
    return yukleyici;
  };
  /** Kartın kayıt modu kapalıyken en son gösterildiği mod revizyonu; yoksa kabul edilemez. */
  let kartRev: number | null = null;
  sunucu.metotKaydet('config.yenidenYukle', async (p) => {
    if (!Bos.safeParse(p ?? {}).success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    const y = gerekli();
    const sonuc = await y.yukle('ic');
    degisince();
    const mod = sunucu.kayitModu.anlik();
    kartRev = mod.acik ? null : mod.rev;
    return durumOzeti(y, sonuc);
  }, { sonuc: { sema: YenidenYukleSonucu, adIcermez: false } });
  sunucu.metotKaydet('config.kalkanOnayla', (p) => {
    const g = KalkanParams.safeParse(p);
    if (!g.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    const y = gerekli();
    const ozet = g.data.ozet.replaceAll('-', '');
    if (g.data.karar === 'kabul') {
      const mod = sunucu.kayitModu.anlik();
      if (mod.acik || kartRev !== mod.rev) {
        throw new IpcHatasi('kayit_modu', 'Yapılandırma kabulü kayıt modunda ya da mod değiştikten sonra yapılamaz; kartı yenileyin');
      }
      if (!kartTamMi(y)) {
        throw new IpcHatasi('onay_cok_buyuk', 'Değişikliklerin tamamı kartta eksiksiz gösterilemiyor; ofis.yaml düzenlemesini bölün ya da değeri kısaltın');
      }
    }
    // `yeniden`: ret geri alınır, kart sonraki config.yenidenYukle ile yeniden açılır (kabul ayrıca gerekir).
    const uygulandi = g.data.karar === 'kabul' ? y.bekleyenOnayiKabulEt(ozet)
      : g.data.karar === 'yeniden' ? y.reddiGeriAl(ozet)
        : y.bekleyenOnay()?.ozet === ozet && y.bekleyenOnayiReddet();
    if (uygulandi) degisince();
    return { uygulandi };
  }, { sonuc: { sema: KalkanSonucu, adIcermez: true } });
}
