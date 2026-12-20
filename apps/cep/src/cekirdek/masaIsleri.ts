import type { IsListeYuku } from '@ofis/mobil-protokol';
import type { IsOlayi } from './durum.js';

export type MasaYaniti = { islemId: string; metin: string; zaman: number };
export type MasaDurumu = {
  liste: IsListeYuku | null;
  olaylar: Record<string, IsOlayi[]>;
  yanitlar: Record<string, MasaYaniti[]>;
};

export const BOS_MASA: MasaDurumu = { liste: null, olaylar: {}, yanitlar: {} };
export const MASA_OLAY_EN_COK = 200;
export const MASA_YANIT_EN_COK = 20;

/** `gizle` (kayıt modu): satırlar içeriksiz uygulanır; iş görünür ve durdurulabilir kalır, içerik saklanmaz. */
export function isListeUygula(masa: MasaDurumu, gelen: IsListeYuku, gizle = false): MasaDurumu {
  if (masa.liste !== null && gelen.rev < masa.liste.rev) return masa;
  const liste = !gizle ? gelen : { ...gelen, isler: gelen.isler.map((is) => ({
    gorevId: is.gorevId, asama: is.asama, olusturuldu: is.olusturuldu, guncellendi: is.guncellendi, gizli: true as const,
  })), ...(gelen.terminaller === undefined ? {} : { terminaller: gelen.terminaller.map((t) => ({
    termId: t.termId, durum: t.durum, gizli: true, uzaktan: false, olusturuldu: t.olusturuldu, guncellendi: t.guncellendi,
  })) }) };
  const gorunur = new Set(liste.isler.filter((is) => !is.gizli).map((is) => is.gorevId));
  const yanitGorunur = new Set([...gorunur, ...(liste.terminaller ?? []).filter((t) => !t.gizli).map((t) => t.termId)]);
  return {
    liste,
    olaylar: Object.fromEntries(Object.entries(masa.olaylar).filter(([id]) => gorunur.has(id))),
    yanitlar: Object.fromEntries(Object.entries(masa.yanitlar).filter(([id]) => yanitGorunur.has(id))),
  };
}

export function masaGorunurMu(masa: MasaDurumu, gorevId: string): boolean {
  return masa.liste?.isler.some((is) => is.gorevId === gorevId && !is.gizli) ?? false;
}

export function terminalGorunurMu(masa: MasaDurumu, termId: string): boolean {
  return masa.liste?.terminaller?.some((t) => t.termId === termId && !t.gizli) ?? false;
}

/** Yerel "Sen:" kaydı iş ya da terminal için tutulur. */
export function yerelKayitGorunurMu(masa: MasaDurumu, id: string): boolean {
  return masaGorunurMu(masa, id) || terminalGorunurMu(masa, id);
}

/** Yanıtta Mac'e giden `gordu`: telefondaki satırın son güncellemesi; satır yoksa alan gitmez. */
export function masaGorduAlani(masa: MasaDurumu, gorevId: string): { gordu?: number } {
  const is = masa.liste?.isler.find((x) => x.gorevId === gorevId);
  return is === undefined ? {} : { gordu: is.guncellendi };
}

export function masaOlayEkle(masa: MasaDurumu, gorevId: string, olaylar: readonly IsOlayi[]): MasaDurumu {
  if (olaylar.length === 0 || !masaGorunurMu(masa, gorevId)) return masa;
  const onceki = Object.hasOwn(masa.olaylar, gorevId) ? masa.olaylar[gorevId] ?? [] : [];
  return { ...masa, olaylar: { ...masa.olaylar, [gorevId]: [...onceki, ...olaylar].slice(-MASA_OLAY_EN_COK) } };
}

export function masaYanitiEkle(masa: MasaDurumu, gorevId: string, islemId: string, metin: string, zaman: number): MasaDurumu {
  const onceki = Object.hasOwn(masa.yanitlar, gorevId) ? masa.yanitlar[gorevId] ?? [] : [];
  const yeni = [...onceki, { islemId, metin, zaman }].slice(-MASA_YANIT_EN_COK);
  return { ...masa, yanitlar: { ...masa.yanitlar, [gorevId]: yeni } };
}

export function masaMaskele(masa: MasaDurumu): MasaDurumu {
  const yanitlar = Object.fromEntries(Object.entries(masa.yanitlar)
    .map(([id, yanitlar]) => [id, yanitlar.map((y) => ({ ...y, metin: '' }))]));
  return { ...BOS_MASA, yanitlar };
}
