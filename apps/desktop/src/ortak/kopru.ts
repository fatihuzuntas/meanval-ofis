// main ↔ preload ↔ renderer köprüsünün ortak sözleşmesi (plan §3.1, §8.4).
// Bu dosya Node ve DOM'a bağımlı değildir; üç taraf da içe aktarır.
import type { KayitliOlay, PanoBaglantiTuru, TerminalCercevesi } from '@ofis/contracts';

/** Preload ile main arasındaki IPC kanal adları. Ham ipcRenderer renderer'a açılmaz. */
export const KANALLAR = {
  cagir: 'ofis:cagir',
  abone: 'ofis:abone',
  aboneIptal: 'ofis:aboneIptal',
  olay: 'ofis:olay',
  terminal: 'ofis:terminal',
  baglantiSor: 'ofis:baglantiSor',
  baglanti: 'ofis:baglanti',
  yenidenBaglan: 'ofis:yenidenBaglan',
  googleGirisAc: 'ofis:googleGirisAc',
  projeBaglantiAc: 'ofis:projeBaglantiAc',
  uzaktanAc: 'ofis:uzaktanAc',
  terminalUzaktanAc: 'ofis:terminalUzaktanAc',
  terminalBaglantiAc: 'ofis:terminalBaglantiAc',
  hostSurumu: 'ofis:hostSurumu',
  hostSurumuSor: 'ofis:hostSurumuSor',
  hostYenidenBaslat: 'ofis:hostYenidenBaslat',
  pencereDurumu: 'ofis:pencereDurumu',
  pencereDurumuSor: 'ofis:pencereDurumuSor',
  terminalPenceresi: 'ofis:terminalPenceresi',
  terminalPenceresiSor: 'ofis:terminalPenceresiSor',
  terminalPenceresiDurumu: 'ofis:terminalPenceresiDurumu',
  terminalSec: 'ofis:terminalSec',
  terminalSecSor: 'ofis:terminalSecSor',
} as const;

/** Gömülü terminalin RC oturum adresi: renderer yakalar, main yeniden doğrular; başka her şey genel adrese düşer. */
export const TERMINAL_OTURUM_DESENI = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,64}$/;

export type BaglantiDurumu =
  | { durum: 'baglaniyor'; deneme: number }
  | { durum: 'bagli'; hostVersion: string; protocolVersion: number }
  | { durum: 'kopuk'; neden: string; sonrakiDenemeMs: number }
  | { durum: 'hata'; kod: string; mesaj: string }
  | { durum: 'kapali' };

export interface KopruHatasi {
  kod: string;
  mesaj: string;
}

export type CagriSonucu =
  | { ok: true; result: unknown; modRev: number }
  | { ok: false; hata: KopruHatasi; modRev?: number };

export type KopruOnayi = { ok: true } | { ok: false; hata: KopruHatasi };

const TERMINAL_BAGLANTI_AZAMI = 2048;

/**
 * Gömülü terminalde tıklanan bağlantı: yalnız kimliksiz, boşluksuz ve denetim karaktersiz http(s) adresi.
 * Preload ve main aynı saf denetimi kullanır; dönen `url` normalleşmiş `href`.
 */
export function terminalBaglantiUrlDogrula(url: unknown): { ok: true; url: string } | { ok: false; hata: KopruHatasi } {
  const red = { ok: false, hata: { kod: 'url_reddedildi', mesaj: 'Yalnız http(s) bağlantısı açılabilir' } } as const;
  if (typeof url !== 'string' || url.length === 0 || url.length > TERMINAL_BAGLANTI_AZAMI) return red;
  if (/[\p{Cc}\s]/u.test(url)) return red;
  let ayrik: URL;
  try {
    ayrik = new URL(url);
  } catch {
    return red;
  }
  if (ayrik.protocol !== 'http:' && ayrik.protocol !== 'https:') return red;
  if (ayrik.username !== '' || ayrik.password !== '' || ayrik.href.length > TERMINAL_BAGLANTI_AZAMI) return red;
  return { ok: true, url: ayrik.href };
}

/**
 * Bağlı host'un bu uygulamanın başlatacağı girişe göre durumu (tur 4 bulgu 1). `eski`: güncellemeden sonra
 * eski detached host yaşıyor; `etkinKosu` null ise sayı alınamadı (ör. protokol uyuşmazlığı).
 */
export type HostSurumDurumu =
  | { durum: 'guncel' }
  | { durum: 'eski'; etkinKosu: number | null }
  | { durum: 'yeniden_baslatiliyor' };

/** `etkin_kosu`: zorlamadan yeniden başlatma reddedildi; arayüz uyarıp `zorla: true` ile yineler. */
export type HostYenidenBaslatSonucu =
  | { ok: true }
  | { ok: false; kod: string; mesaj: string; etkinKosu?: number | null };

/** Pencerenin rolü: ana ofis penceresi ya da yalnız terminallerin olduğu ayrık pencere. */
export type PencereTuru = 'ana' | 'terminal';

/** Ayrık terminal penceresi eylemi: `ayir`/`goster` yalnız ana pencereden, `birlestir` yalnız ayrık pencereden. */
export type TerminalPenceresiEylemi = 'ayir' | 'birlestir' | 'goster';

/** Ana pencereye itilir: terminaller ayrık pencerede mi. */
export interface TerminalPenceresiDurumu {
  readonly ayrik: boolean;
}

/** Pencere çerçevesi durumu: macOS tam ekranında gömülü trafik ışıkları gizlenir, üst bar dolgusu kalkar. */
export interface PencereDurumu {
  tamEkran: boolean;
}

/** `window.ofis`: renderer'ın dış dünyaya tek kapısı. */
export interface OfisKoprusu {
  /** Yalnız metod adı ve params; main `MetodSemasi` ile doğrular. */
  cagir(method: string, params?: unknown): Promise<CagriSonucu>;
  /**
   * `afterEventId` sonrasından olay akışı; her olay kayıt modu revizyonunu (`modRev`) taşır. Ayrık terminal
   * penceresinde içerik gönderilmez (`olay` null gelir), yalnız `modRev` kullanılmalı.
   */
  abone(afterEventId: number, cb: (olay: KayitliOlay, modRev: number) => void): () => void;
  /** Bağlantı durumunu hemen ve her değişimde bildirir; dönen fonksiyon dinlemeyi bırakır. */
  baglanti(cb: (durum: BaglantiDurumu) => void): () => void;
  /** Bekleyen geri çekilmeyi atlayıp hemen yeniden bağlanmayı dener. */
  yenidenBaglan(): Promise<void>;
  /** Yalnız `https://accounts.google.com/` önekli Google giriş adresini sistem tarayıcısında açar. */
  googleGirisAc(url: string): Promise<KopruOnayi>;
  /** Projenin canlı/demo/Coolify bağlantısını açar; adres renderer'dan değil host panosundan çözülür. */
  projeBaglantiAc(projeId: string, tur: PanoBaglantiTuru): Promise<KopruOnayi>;
  /** Claude görevinin claude.ai uzak oturumunu açar; adres renderer'dan değil host'tan çözülür. */
  uzaktanAc(kosuId: string): Promise<KopruOnayi>;
  /** Gömülü terminalin RC oturumunu açar: geçerli `adres` (TERMINAL_OTURUM_DESENI) ya da kimliksiz claude.ai/code. */
  terminalUzaktanAc(adres?: string): Promise<KopruOnayi>;
  /** Terminalde tıklanan http(s) bağlantısını sistem tarayıcısında açar (`terminalBaglantiUrlDogrula`). */
  terminalBaglantiAc?(url: string): Promise<KopruOnayi>;
  /** Host sürüm durumunu hemen ve her değişimde bildirir; dönen fonksiyon dinlemeyi bırakır. */
  hostSurumu?(cb: (durum: HostSurumDurumu) => void): () => void;
  /** Host'u düzenli kapatıp yenisini başlatır; `zorla` olmadan etkin koşu varken reddeder. */
  hostYenidenBaslat?(zorla: boolean): Promise<HostYenidenBaslatSonucu>;
  /** Gömülü terminal itme çerçevelerini (`terminal.veri|durum|sahne`) dinler; dönen fonksiyon bırakır. */
  terminalDinle?(cb: (c: TerminalCercevesi) => void): () => void;
  /** `process.platform` (ör. `darwin`); üst barın trafik ışığı boşluğu yalnız macOS'ta. */
  readonly platform?: string;
  /** Pencere durumunu (tam ekran) hemen ve her değişimde bildirir; dönen fonksiyon dinlemeyi bırakır. */
  pencereDurumu?(cb: (durum: PencereDurumu) => void): () => void;
  /** Yalnız sürükle-bırak görselleri için yerel dosya yolunu döndürür (`webUtils.getPathForFile`). */
  dosyaYolu?(file: File): string;
  /** Bu pencerenin rolü (main `--ofis-pencere=` argümanıyla verir); yoksa ya da bozuksa `ana`. */
  readonly pencereTuru?: PencereTuru;
  /** Ayrık terminal penceresini açar (`ayir`), öne getirir (`goster`, isteğe bağlı termId seçilir) ya da kapatır (`birlestir`). */
  terminalPenceresi?(eylem: TerminalPenceresiEylemi, termId?: string): Promise<KopruOnayi>;
  /** Yalnız ana pencere: ayrık durum hemen ve her değişimde; dönen fonksiyon bırakır. */
  terminalPenceresiDurumu?(cb: (durum: TerminalPenceresiDurumu) => void): () => void;
  /** Yalnız ayrık pencere: ana pencereden `goster(termId)` ile seçilmesi istenen oturum; kayıtta bekleyen seçim de gelir. */
  terminalSecDinle?(cb: (termId: string) => void): () => void;
}
