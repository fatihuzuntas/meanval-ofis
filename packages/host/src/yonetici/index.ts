// Yönetici çekirdek kurulumu (iş 3): istek deposu, kök yardımcı köprüsü, içeriksiz günlük ve 0600 Unix soketi.
// Host açılışına bağlantı iş 7'de yapılır; burada yalnız kurulum dışa aktarılır.
import { YoneticiGunlugu } from './gunluk.js';
import { YoneticiIstekleri } from './istekler.js';
import { yoneticiSoketYolu, YoneticiSoketi, type ProjeAdiCozucu, type TokenDogrulayici } from './soket.js';
import { KokYardimci, type YardimciExecFile } from './yardimci.js';

export * from './gunluk.js';
export * from './istekler.js';
export * from './rozetler.js';
export * from './soket.js';
export * from './yardimci.js';

export interface YoneticiKurulumu {
  soketDizini: string;
  kayitModu: { readonly acik: boolean };
  tokenDogrulayici?: TokenDogrulayici;
  projeAdiCoz?: ProjeAdiCozucu;
  acikAnahtar?: Uint8Array | (() => Uint8Array | undefined);
  makineId?: string;
  execFile?: YardimciExecFile;
  sudoYolu?: string;
  yardimciYolu?: string;
  saat?: () => number;
  omurMs?: number;
  log?: (satir: string) => void;
  istekZamanAsimiMs?: number;
}

export interface YoneticiKatmani {
  readonly istekler: YoneticiIstekleri;
  readonly soket: YoneticiSoketi;
  readonly yardimci: KokYardimci;
  readonly gunluk: YoneticiGunlugu;
  kapat(): Promise<void>;
}

export function yoneticiKur(k: YoneticiKurulumu): YoneticiKatmani {
  const gunluk = new YoneticiGunlugu({
    ...(k.saat === undefined ? {} : { saat: k.saat }),
    ...(k.log === undefined ? {} : { log: k.log }),
  });
  const yardimci = new KokYardimci({
    ...(k.execFile === undefined ? {} : { execFile: k.execFile }),
    ...(k.sudoYolu === undefined ? {} : { sudoYolu: k.sudoYolu }),
    ...(k.yardimciYolu === undefined ? {} : { yardimciYolu: k.yardimciYolu }),
    ...(k.acikAnahtar === undefined ? {} : { acikAnahtar: k.acikAnahtar }),
    ...(k.makineId === undefined ? {} : { makineId: k.makineId }),
  });
  const istekler = new YoneticiIstekleri({
    kayitModu: k.kayitModu,
    gunluk,
    ...(k.saat === undefined ? {} : { saat: k.saat }),
    ...(k.omurMs === undefined ? {} : { omurMs: k.omurMs }),
  });
  const soket = new YoneticiSoketi({
    soketYolu: yoneticiSoketYolu(k.soketDizini),
    istekler,
    yardimci,
    gunluk,
    ...(k.tokenDogrulayici === undefined ? {} : { tokenDogrulayici: k.tokenDogrulayici }),
    ...(k.projeAdiCoz === undefined ? {} : { projeAdiCoz: k.projeAdiCoz }),
    ...(k.saat === undefined ? {} : { saat: k.saat }),
    ...(k.istekZamanAsimiMs === undefined ? {} : { istekZamanAsimiMs: k.istekZamanAsimiMs }),
  });
  return {
    istekler,
    soket,
    yardimci,
    gunluk,
    async kapat() {
      await soket.kapat();
      istekler.kapat();
    },
  };
}
