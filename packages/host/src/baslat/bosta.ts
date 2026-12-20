// Boşta kapanma (plan §3.2 madde 5): 10 dk istemci yok + aktif koşu yok + yönetilen uygulama/canlı terminal yok +
// etkin rutin/outbox/bildirim takvimi yok → host kendini düzenli kapatır.
import type { OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { rutinCalisirMi, rutinProjeEngeli } from '../rutinler/servis.js';

export const BOSTA_KAPANMA_MS = 10 * 60_000;
export const BOSTA_DENETIM_MS = 30_000;

const AKTIF_KOSU = "SELECT COUNT(*) AS n FROM run WHERE status IN ('kuyrukta','basliyor','calisiyor','onay_bekliyor','limit_bekliyor')";

export interface BostaKosullari {
  db: Db;
  baglantiSayisi: () => number;
  calisanUygulamaVar: () => boolean;
  bekleyenBildirim: () => number;
  etkin: () => OfisYaml | null;
  /** Canlı gömülü terminal (PTY) sayısı; > 0 iken host boşta değildir. */
  canliTerminal?: () => number;
}

/** Host'u ayakta tutan etkin takvim: rutin, Telegram bildirimi, kişisel hatırlatma ya da mobil köprü. */
export function takvimEtkinMi(veri: OfisYaml | null): boolean {
  if (veri === null) return false;
  // Servisin çalıştırmayacağı rutin (kapalı, projeli rol çalışanına bağlı ya da projesi pasif) host'u tutmaz.
  const rutin = (veri.rutinler ?? []).some((r) => rutinCalisirMi(veri, r) && rutinProjeEngeli(veri, r) === null);
  const telegram = veri.telegram?.etkin === true;
  const kisisel = veri.kisisel?.ilac?.etkin === true || veri.kisisel?.takvim?.etkin === true;
  // Meanval Cep: köprü etkinken telefondan gelen iş anında başlamalı (mobil-uygulama §13).
  const mobil = veri.mobil?.etkin === true;
  return rutin || telegram || kisisel || mobil;
}

/** Şu an boşta mı (istemci sayısı dahil); süre sayımı dışarıda. */
export function bostaMi(k: BostaKosullari): boolean {
  if (k.baglantiSayisi() > 0) return false;
  if ((k.db.get<{ n: number }>(AKTIF_KOSU)?.n ?? 0) > 0) return false;
  if (k.calisanUygulamaVar()) return false;
  if ((k.canliTerminal?.() ?? 0) > 0) return false;
  if (k.bekleyenBildirim() > 0) return false;
  return !takvimEtkinMi(k.etkin());
}

/** Koşullar `sureMs` boyunca kesintisiz sağlanınca `kapat`ı bir kez çağırır. Durdurucu döndürür. */
export function bostaIzleyiciBaslat(
  k: BostaKosullari,
  kapat: () => void,
  sec: { sureMs?: number; aralikMs?: number; saat?: () => number } = {},
): () => void {
  const sure = sec.sureMs ?? BOSTA_KAPANMA_MS;
  const saat = sec.saat ?? Date.now;
  let bostaBaslangic: number | null = null;
  let bitti = false;
  const zamanlayici = setInterval(() => {
    if (bitti) return;
    let bos: boolean;
    try {
      bos = bostaMi(k);
    } catch {
      bos = false; // denetlenemiyorsa açık kal
    }
    if (!bos) {
      bostaBaslangic = null;
      return;
    }
    const simdi = saat();
    bostaBaslangic ??= simdi;
    if (simdi - bostaBaslangic >= sure) {
      bitti = true;
      clearInterval(zamanlayici);
      kapat();
    }
  }, sec.aralikMs ?? BOSTA_DENETIM_MS);
  zamanlayici.unref();
  return () => {
    bitti = true;
    clearInterval(zamanlayici);
  };
}
