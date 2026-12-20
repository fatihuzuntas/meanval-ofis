// Sahne araç çubuğu durumu (zustand). Kare döngüsü bunu `getState()` ile okur: React yeniden çizimi yok.
import { create } from 'zustand';
import type { DemoSatiri } from '@ofis/sahne-model';
import { saattenAksam } from './mantik/isik.js';
import type { OnAyar } from './mantik/kamera.js';

export interface TurKarti {
  readonly indeks: number;
  readonly toplam: number;
  readonly baslik: string;
  readonly cumle: string;
  /** Kartın üretildiği kayıt modu; farklı moddaki kart çizilmez. */
  readonly kayitModu: boolean;
}

export interface SuruklemeIpucu {
  /** Sürüklenen karakterin görünen adı (kayıt modunda takma ad). */
  readonly ad: string;
  /** İmlecin altındaki bölgenin adı; null = bırakılamaz. */
  readonly hedef: string | null;
  readonly x: number;
  readonly y: number;
}

export interface SahneDurumu {
  readonly acik: boolean;
  readonly onAyar: OnAyar;
  /** Ön ayar düğmesine yeniden basınca da kamera dönsün diye sayaç. */
  readonly onAyarIstegi: number;
  readonly kisaEtiket: boolean;
  readonly olcumAcik: boolean;
  readonly demoHiz: 1 | 8;
  /** Artınca demo baştan oynar; 0 = istek yok. */
  readonly demoIstegi: number;
  readonly demoDurdurIstegi: number;
  /** Döngü yazar: araç çubuğundaki düğme metni için. */
  readonly demoCalisiyor: boolean;
  readonly aksam: boolean;
  /** Kullanıcı gündüz/akşamı elle değiştirdi: saate bağlı otomatik akşam artık uygulanmaz. */
  readonly aksamElle: boolean;
  readonly sinema: boolean;
  /** Artınca tanıtım turu baştan başlar. */
  readonly turIstegi: number;
  /** Döngü yazar: tur sürerken durak kartı; null = tur yok. */
  readonly tur: TurKarti | null;
  readonly oynatimIstegi: number;
  readonly oynatimBetigi: readonly DemoSatiri[] | null;
  readonly oynatimCalisiyor: boolean;
  /** Döngü yazar: üst bar özeti. */
  readonly calisan: number;
  /** Hesap limitinde bekleyen (çalışıyor sayılmaz; canlı 6 F). */
  readonly limitte: number;
  readonly uygulama: number;
  readonly surukleme: SuruklemeIpucu | null;
  ac(acik: boolean): void;
  onAyarSec(o: OnAyar): void;
  kisaEtiketDegistir(): void;
  olcumDegistir(): void;
  demoBaslat(): void;
  demoDurdur(): void;
  hizDegistir(): void;
  demoDurumu(calisiyor: boolean): void;
  aksamDegistir(): void;
  /** Elle değiştirilmediyse akşamı yerel saate göre ayarlar. */
  aksamOtomatik(simdi?: Date): void;
  sinemaDegistir(acik?: boolean): void;
  turBaslat(): void;
  turDurumu(k: TurKarti | null): void;
  oynat(betik: readonly DemoSatiri[]): void;
  oynatimDurumu(calisiyor: boolean): void;
  ozetAyarla(calisan: number, uygulama: number, limitte?: number): void;
  suruklemeAyarla(s: SuruklemeIpucu | null): void;
  /** Esc: önce turu keser, sonra sinemadan çıkar. Bir şey kapattıysa true. */
  kacis(): boolean;
}

export const useSahneDeposu = create<SahneDurumu>()((set, get) => ({
  acik: true,
  onAyar: 'ana',
  onAyarIstegi: 0,
  kisaEtiket: false,
  olcumAcik: false,
  demoHiz: 1,
  demoIstegi: 0,
  demoDurdurIstegi: 0,
  demoCalisiyor: false,
  aksam: false,
  aksamElle: false,
  sinema: false,
  turIstegi: 0,
  tur: null,
  oynatimIstegi: 0,
  oynatimBetigi: null,
  oynatimCalisiyor: false,
  calisan: 0,
  limitte: 0,
  uygulama: 0,
  surukleme: null,
  ac: (acik) => set({ acik }),
  onAyarSec: (onAyar) => set((s) => ({ onAyar, onAyarIstegi: s.onAyarIstegi + 1 })),
  kisaEtiketDegistir: () => set((s) => ({ kisaEtiket: !s.kisaEtiket })),
  olcumDegistir: () => set((s) => ({ olcumAcik: !s.olcumAcik })),
  demoBaslat: () => set((s) => ({ demoIstegi: s.demoIstegi + 1, demoCalisiyor: true, oynatimCalisiyor: false })),
  demoDurdur: () => set((s) => ({ demoDurdurIstegi: s.demoDurdurIstegi + 1, demoCalisiyor: false, oynatimCalisiyor: false })),
  hizDegistir: () => set((s) => ({ demoHiz: s.demoHiz === 1 ? 8 : 1 })),
  demoDurumu: (demoCalisiyor) => set((s) => (s.demoCalisiyor === demoCalisiyor ? s : { demoCalisiyor })),
  aksamDegistir: () => set((s) => ({ aksam: !s.aksam, aksamElle: true })),
  aksamOtomatik: (simdi = new Date()) => set((s) => {
    if (s.aksamElle) return s;
    const aksam = saattenAksam(simdi);
    return s.aksam === aksam ? s : { aksam };
  }),
  sinemaDegistir: (acik) => set((s) => ({ sinema: acik ?? !s.sinema })),
  turBaslat: () => set((s) => ({ turIstegi: s.turIstegi + 1, sinema: false })),
  turDurumu: (tur) => set((s) => (s.tur === tur ? s : { tur })),
  oynat: (oynatimBetigi) => set((s) => ({
    oynatimBetigi, oynatimIstegi: s.oynatimIstegi + 1, oynatimCalisiyor: true, demoCalisiyor: false,
  })),
  oynatimDurumu: (oynatimCalisiyor) => set((s) => (s.oynatimCalisiyor === oynatimCalisiyor ? s : { oynatimCalisiyor })),
  ozetAyarla: (calisan, uygulama, limitte = 0) => set((s) => (
    s.calisan === calisan && s.uygulama === uygulama && s.limitte === limitte ? s : { calisan, uygulama, limitte })),
  suruklemeAyarla: (surukleme) => set({ surukleme }),
  kacis: () => {
    const s = get();
    if (s.tur !== null) {
      set({ tur: null });
      return true;
    }
    if (s.sinema) {
      set({ sinema: false });
      return true;
    }
    return false;
  },
}));
