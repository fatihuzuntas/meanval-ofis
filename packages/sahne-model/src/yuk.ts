// Gevşek şemalı ofis olayı yüklerinden güvenli alan okuma (bilinmeyen alan = undefined).
import type { ProjeYasami } from './cikti.js';

export function metin(yuk: Readonly<Record<string, unknown>>, alan: string): string | undefined {
  const d = yuk[alan];
  return typeof d === 'string' && d.length > 0 ? d : undefined;
}

export function sayi(yuk: Readonly<Record<string, unknown>>, alan: string): number | undefined {
  const d = yuk[alan];
  return typeof d === 'number' && Number.isFinite(d) ? d : undefined;
}

/** Kayıt modunda sahnede gizlenecek hassasiyet (`ozel`, `finans`, `saglik` vb. — `is` dışı her değer). */
export function hassasGorevMi(yuk: Readonly<Record<string, unknown>>): boolean {
  for (const alan of ['sensitivity', 'hassasiyet', 'sinif'] as const) {
    const d = yuk[alan];
    if (typeof d === 'string' && d.length > 0 && d !== 'is') return true;
  }
  return false;
}

/** Kayıt modunda `ozel`/`finans` görev, adım ve koşu olaylarını kimlikleriyle bastırır. */
export function kayitGizliMi(yuk: Readonly<Record<string, unknown>>, gizli: Set<string>): boolean {
  const anahtarlar = (['gorevId', 'adimId', 'runId'] as const).flatMap((a) => {
    const d = metin(yuk, a);
    return d === undefined ? [] : [`${a[0]}:${d}`];
  });
  if (!hassasGorevMi(yuk) && !anahtarlar.some((k) => gizli.has(k))) return false;
  if (gizli.size > 512) gizli.clear();
  for (const k of anahtarlar) gizli.add(k);
  return true;
}

export function yasamMi(d: string | undefined): d is ProjeYasami {
  return d === 'aktif' || d === 'gecici' || d === 'beklemede' || d === 'arsiv';
}

export function ilkAdimCalisani(adimlar: unknown): string | undefined {
  if (!Array.isArray(adimlar)) return undefined;
  const ilk: unknown = adimlar[0];
  if (typeof ilk !== 'object' || ilk === null) return undefined;
  const id: unknown = (ilk as Record<string, unknown>)['calisanId'];
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

/** Limit kaynaklı kapanış: Codex `error.kod: limit`, agy `limitli`, host `adim.hata` `limitli`/`limit_bekliyor`. */
export function limitHatasiMi(yuk: Readonly<Record<string, unknown>>): boolean {
  const kod = metin(yuk, 'kod');
  return kod === 'limit' || kod === 'limitli' || metin(yuk, 'neden') === 'limitli' || metin(yuk, 'durum') === 'limit_bekliyor';
}
