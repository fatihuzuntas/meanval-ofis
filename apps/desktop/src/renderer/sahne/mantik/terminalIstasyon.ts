import type { TerminalCercevesi, TerminalListeSonucu } from '@ofis/contracts';
import type { SahneModeli, TerminalIstasyonu, TerminalSahneDurumu, TerminalSahneGirdisi } from '@ofis/sahne-model';
import { KISISEL_KURUM } from '@ofis/yerlesim';
import type { Nokta, Yer, Yerlesim } from '@ofis/yerlesim';
import type { Group } from 'three';
import { don, odaCercevesi } from '../kur/dekorYardim.js';
import type { OfisNesneleri } from '../kur/ofis.js';
import type { NoktaEki } from './etiket.js';
import { MASA_YUKSEKLIK } from './sabitler.js';
import { ziyaretciYerleri } from './ziyaretci.js';
import { karakterYeri } from './yol.js';

export type TerminalSahneKomutu = TerminalSahneGirdisi | { readonly termId: string } | null;

// Katman ve tembel yüklenen denetçi arasında yalnız sahne komutları geçer.
export const terminalSahneDinleyicileri = new Set<(komut: TerminalSahneKomutu) => void>();
/** Geç yüklenen çizici bağlanınca katman canlı oturumları yeniden bildirir. */
export const terminalSahneBaglantisi: { yenile?: () => void } = {};

interface TerminalCizici {
  readonly aktif: boolean;
  dinle(modelAl: () => SahneModeli | null, cizimIste: (() => void) | undefined): void;
  yerlestir(model: SahneModeli, y: Yerlesim, ofis: OfisNesneleri, saniye: number): boolean;
  ekler(): readonly NoktaEki[];
  birak(): void;
}

// Çizici tuvalle yüklenir. Başsız denetçi JSX'e bağımlı kalmaz.
export const terminalCizici: { kur?: (kok: Group) => TerminalCizici } = {};

export function terminalHedefleri(liste: TerminalListeSonucu): Map<string, string> {
  return new Map(liste.oturumlar.flatMap(({ termId, hedef, durum }) => durum === 'canli'
    ? [[termId, hedef.tur === 'proje' ? hedef.projeId : KISISEL_KURUM] as const] : []));
}

/**
 * Yeni görülen canlı oturum için başlangıç karesi (boşta oturum da masasında görünür), ardından host
 * özetindeki son araç ve bekleme olayları: yeniden kurulan sahne '!' işaretini ve istasyonu geri alır.
 */
export function terminalBaslangiclari(liste: TerminalListeSonucu, bilinen: ReadonlyMap<string, string>): TerminalSahneGirdisi[] {
  return liste.oturumlar.flatMap((o) => {
    if (o.durum !== 'canli' || bilinen.has(o.termId)) return [];
    const { termId } = o;
    const hedefProjeId = o.hedef.tur === 'proje' ? o.hedef.projeId : KISISEL_KURUM;
    // Kancanın son bildirdiği kimlik DB'dekinden yenidir (/resume ile başka satırın oturumu).
    const sessionId = o.sahne?.sessionId ?? o.sessionId;
    const baslangic: TerminalSahneGirdisi = { termId, hedefProjeId, baslangic: true, olay: { olay: 'SessionStart', sessionId } };
    return [baslangic, ...(o.sahne?.olaylar ?? []).map((olay) => ({ termId, hedefProjeId, olay: { ...olay, sessionId } }))];
  });
}

/** Karenin sahnedeki bekleme işaretine etkisi (sahne-model ve host özetiyle aynı kural): kurar, siler ya da dokunmaz. */
export function beklemeEtkisi(olay: TerminalSahneGirdisi['olay']['olay']): boolean | undefined {
  if (olay === 'PermissionRequest' || olay === 'Notification') return true;
  if (olay === 'SessionStart' || olay === 'SessionEnd' || olay === 'UserPromptSubmit' || olay === 'PostToolUse'
    || olay === 'PostToolUseFailure' || olay === 'Stop') return false;
  return undefined;
}

/**
 * Ekrandaki bekleme işaretinin izi: sahne-model'in kimlik kuralıyla (başka oturumun karesi atılır, başlangıç
 * karesinin varsayılan kimliği ilk olayla benimsenir) aynı karelerle güncellenir.
 */
export class TerminalBeklemeIzi {
  readonly #oturumlar = new Map<string, { sessionId: string; varsayim: boolean; bekliyor: boolean }>();

  uygula(komut: TerminalSahneKomutu): void {
    if (komut === null || !('olay' in komut)) {
      if (komut === null) this.#oturumlar.clear();
      else this.#oturumlar.delete(komut.termId);
      return;
    }
    const { termId, olay } = komut;
    if (olay.olay === 'SessionStart') {
      this.#oturumlar.set(termId, { sessionId: olay.sessionId, varsayim: komut.baslangic === true, bekliyor: false });
      return;
    }
    let k = this.#oturumlar.get(termId);
    if (k === undefined) {
      // Model kaydı olmayan oturumda bitiş ve Notification karesini atar, ara olayla oturum kurar.
      if (olay.olay === 'SessionEnd' || olay.olay === 'Notification' || beklemeEtkisi(olay.olay) === false) return;
      k = { sessionId: olay.sessionId, varsayim: false, bekliyor: false };
      this.#oturumlar.set(termId, k);
    } else if (k.varsayim) {
      k.sessionId = olay.sessionId;
      k.varsayim = false;
    } else if (k.sessionId !== olay.sessionId) return;
    if (olay.olay === 'SessionEnd') {
      this.#oturumlar.delete(termId);
      return;
    }
    const etki = beklemeEtkisi(olay.olay);
    if (etki !== undefined) k.bekliyor = etki;
  }

  bekleyenler(): Set<string> {
    return new Set([...this.#oturumlar].flatMap(([termId, k]) => (k.bekliyor ? [termId] : [])));
  }
}

/**
 * Uzlaştırma: bilinen canlı terminalin ekrandaki bekleme işareti host özetiyle çelişiyorsa (kopuklukta kaçan
 * Stop ya da PermissionRequest) yeniden kurulur. Liste beklenirken kare almış terminal atlanır (özet eski olabilir).
 */
export function yenidenKurulacaklar(
  liste: TerminalListeSonucu, bilinen: ReadonlyMap<string, string>, bekleyenler: ReadonlySet<string>,
  degisenler: ReadonlySet<string>,
): string[] {
  return liste.oturumlar.flatMap((o) => {
    if (o.durum !== 'canli' || !bilinen.has(o.termId) || degisenler.has(o.termId)) return [];
    const ozetteBekliyor = (o.sahne?.olaylar ?? []).some((olay) => beklemeEtkisi(olay.olay) === true);
    return ozetteBekliyor === bekleyenler.has(o.termId) ? [] : [o.termId];
  });
}

export function terminalSahneGirdisi(
  cerceve: TerminalCercevesi, hedefler: ReadonlyMap<string, string>, kayitModu: boolean,
): TerminalSahneGirdisi | undefined {
  if (kayitModu || cerceve.tur !== 'terminal.sahne') return undefined;
  const { termId, olay } = cerceve;
  const hedefProjeId = hedefler.get(termId);
  return hedefProjeId === undefined ? undefined : { termId, olay, hedefProjeId };
}

export function terminalSonu(termId: string, durum: TerminalSahneDurumu): TerminalSahneGirdisi | undefined {
  const oturum = durum.get(termId);
  return oturum && { termId, hedefProjeId: oturum.hedefProjeId, olay: { olay: 'SessionEnd', sessionId: oturum.sessionId } };
}

export function terminalMasasi(y: Yerlesim, hedefProjeId: string): Yer | undefined {
  const yer = hedefProjeId === KISISEL_KURUM
    ? karakterYeri(y, 'kisisel-asistan') ?? y.yerler.find((r) => r.kurumId === KISISEL_KURUM && r.tur === 'koltuk')
    : karakterYeri(y, hedefProjeId);
  return yer?.tur === 'koltuk' || yer?.tur === 'pod-koltuk' ? yer : undefined;
}

export interface IstasyonNoktasi extends Nokta {
  readonly y: number;
  readonly ad: string;
}

/** İz uçları mevcut ekran, raf, kitaplık, terminaller ve oda dekorunu izler. */
export function terminalIstasyonNoktasi(y: Yerlesim, masa: Yer, istasyon: TerminalIstasyonu): IstasyonNoktasi | undefined {
  switch (istasyon) {
    case 'masaEkrani':
      return { ...don({ ...masa, ry: masa.yon }, 0, masa.tur === 'pod-koltuk' ? 0.6 : 0.72), y: MASA_YUKSEKLIK + 0.25, ad: 'Masa ekranı' };
    case 'sunucuDolabi': {
      const raf = y.yanBina.rafUniteleri[0]?.sinir;
      return raf && { x: (raf.x0 + raf.x1) / 2, z: (raf.z0 + raf.z1) / 2, y: 2, ad: 'Sunucu dolabı' };
    }
    case 'kutuphane': {
      const okuma = y.yanBina.dekorlar.find((d) => d.tur === 'okuma-kosesi');
      const yer = okuma ? don({ ...okuma, ry: okuma.yon }, 0, -1.25) : y.yerler.find((r) => r.tur === 'okuma');
      return yer && { x: yer.x, z: yer.z, y: 1.8, ad: 'Kütüphane' };
    }
    case 'chromeKosesi':
    case 'santral': {
      const chrome = istasyon === 'chromeKosesi';
      const yer = ziyaretciYerleri(y)[chrome ? 0 : 2]?.terminal;
      return yer && { ...yer, y: 1.45, ad: chrome ? 'Chrome köşesi' : 'Santral' };
    }
    case 'beyazTahta': {
      const oda = y.odalar.find((r) => r.ortakProje && r.id === masa.bolge)
        ?? y.odalar.find((r) => r.ortakProje) ?? y.odalar.find((r) => r.id === masa.bolge)
        ?? y.odalar.find((r) => r.gm);
      const yer = oda ? don(odaCercevesi(oda), 0, 0.09) : don({ ...masa, ry: masa.yon }, 0, 1.2);
      return { ...yer, y: 1.75, ad: 'Beyaz tahta' };
    }
  }
}
