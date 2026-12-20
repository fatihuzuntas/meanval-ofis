// Uygulama yaşam döngüsü ve tray menüsü — Electron'suz saf mantık (v4 §27.0 "Mac kanalı", S11 açık 1).
// Pencere kapanınca uygulama (ve host bağlantısı = bildirim yolu) yaşar; yalnız tray'deki "Çık" ya da
// sistem çıkışı (⌘Q, oturum kapanışı: `before-quit`) uygulamayı kapatır.
import type { BaglantiDurumu } from '../ortak/kopru.js';

export interface UyanisBaglanti {
  readonly durum: BaglantiDurumu;
  yenidenBaglan(): void;
}

export interface UyanisTerminalKanali {
  baglanmayaCalis(): void;
}

/** Sistem uyanınca (`powerMonitor` `resume`): kopuk/hatalı soketleri geri çekilme beklemeden hemen yeniden bağlar. */
export function uyanincaYenidenBaglan(vekili: UyanisBaglanti, terminalKanali?: UyanisTerminalKanali): void {
  const d = vekili.durum.durum;
  if (d === 'kopuk' || d === 'hata') vekili.yenidenBaglan();
  terminalKanali?.baglanmayaCalis();
}

export class UygulamaYasami {
  #cikiyor = false;

  get cikiyor(): boolean {
    return this.#cikiyor;
  }

  /** Tray "Çık" ya da `before-quit`: bundan sonra pencere kapanışı çıkışı engellemez. */
  cikisBasladi(): void {
    this.#cikiyor = true;
  }

  /** `window-all-closed` kararı: true → çıkılmalı. Çıkış istenmediyse uygulama tray'de yaşar. */
  tumPencerelerKapandi(): boolean {
    return this.#cikiyor;
  }
}

export type TrayEylemi = 'ac' | 'oturumAcilisi' | 'cik';

export type TrayOgesi =
  | { readonly tur: 'ayirac' }
  | { readonly tur: 'oge'; readonly etiket: string; readonly eylem: TrayEylemi }
  | { readonly tur: 'onay'; readonly etiket: string; readonly eylem: TrayEylemi; readonly isaretli: boolean };

export interface TrayDurumu {
  /** Oturum açılış öğesi: null → bu platformda desteklenmiyor (menüde gösterilmez). */
  readonly oturumAcilisi: boolean | null;
}

/** Tooltip sabittir: tray'e ad, sayı ya da durum içeriği girmez. Kayıt modunu bilmediği için kurum adı da taşımaz (v4 §28.4). */
export const TRAY_ARACI_IPUCU = 'Ofis';

/**
 * Menü yalnız sabit etiketler taşır; hiçbir host verisi parametre olarak girmez. Böylece kişisel
 * içerik tray'e yapısal olarak sızamaz. Oturum açılış öğesini kullanıcı açar (uygulama kendiliğinden açmaz).
 */
export function trayMenusu(d: TrayDurumu): readonly TrayOgesi[] {
  const oge: TrayOgesi[] = [{ tur: 'oge', etiket: "Ofis'i aç", eylem: 'ac' }];
  if (d.oturumAcilisi !== null) {
    oge.push(
      { tur: 'ayirac' },
      { tur: 'onay', etiket: 'Oturum açılışında başlat', eylem: 'oturumAcilisi', isaretli: d.oturumAcilisi },
    );
  }
  oge.push({ tur: 'ayirac' }, { tur: 'oge', etiket: 'Çık', eylem: 'cik' });
  return oge;
}

export interface TrayIslemleri {
  ac(): void;
  cik(): void;
  /** Oturum açılış öğesini ayarlar; hata yutulmaz, çağıran günlüğe yazar. */
  oturumAcilisiAyarla(ac: boolean): void;
}

/** Menü eyleminin işleyicisi; `oturumAcilisi` için işaretin yeni değeri verilir. */
export function trayEylemiUygula(eylem: TrayEylemi, isaretli: boolean | undefined, i: TrayIslemleri): void {
  if (eylem === 'ac') i.ac();
  else if (eylem === 'cik') i.cik();
  else if (isaretli !== undefined) i.oturumAcilisiAyarla(isaretli);
}
