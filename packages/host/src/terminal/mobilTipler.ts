// Telefon durumu tipleri (mobilDurum.ts'ten yeniden ihraç edilir).
import type { TerminalHassasiyeti, TerminalHedef } from '@ofis/contracts';

export type TerminalMobilDurum = 'calisiyor' | 'onayBekliyor' | 'yanitBekliyor' | 'bitti' | 'kesildi';
/** Canlı terminale iş yazılabilir mi: hazır (SessionStart görüldü, onay yok), onayda, hazır değil, canlı değil. */
export type TerminalYazilabilirlik = 'hazir' | 'onayda' | 'hazirDegil' | 'yok';

/** Servisin yaşam döngüsü bildirimleri (hata akışı bozmaz; çağıran yutar). */
export interface TerminalDinleyici {
  acildi(o: { termId: string; hedef: TerminalHedef; hassasiyet: TerminalHassasiyeti; uzaktan: boolean; baslangic: number }): void;
  /** PTY girdisi; yalnız onayı çözen tuşlar (onayiCozenGirdi) beklemeyi bitirir. */
  girdi(termId: string, veri: string): void;
  kapandi(termId: string, durum: 'bitti' | 'guvenReddi', kullanici: boolean): void;
}

export interface TerminalMobilOturumu {
  termId: string;
  hedefTur: 'proje' | 'kisisel';
  projeId?: string;
  hassasiyet: 'is' | 'ozel';
  durum: TerminalMobilDurum;
  baslangic: number;
  guncellendi: number;
  uzaktan: boolean;
  // Meşgul alanları: yalnız canlı kayıtta (mobilMesgul.ts).
  sonOlay?: number;
  acikArac?: { ad: string; baslangic: number };
  sirada?: number;
  dongu?: true;
  teslimSorunu?: true;
}

export type TerminalMobilDegisimi =
  | { tur: 'durum'; oturum: TerminalMobilOturumu; onayBolumu: number; etiket?: string }
  | { tur: 'kapandi'; termId: string; durum: 'bitti' | 'guvenReddi'; kullanici: boolean; hassasiyet: 'is' | 'ozel'; etiket?: string; baslangic: number };

export interface TerminalMobilKaynagi {
  oturumlar(esik: number, sinir: number): TerminalMobilOturumu[];
  dinle(fn: (d: TerminalMobilDegisimi) => void): () => void;
  readonly acilistaKesilen: number;
  /** Canlı terminalin RC oturum adresi (PTY çıktısından); yoksa undefined. */
  adres(termId: string): string | undefined;
}
