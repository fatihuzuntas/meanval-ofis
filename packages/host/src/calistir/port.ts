// Port ataması ve çakışma (plan §5.2). Port denemesi 127.0.0.1'de bind ile; sahibi lsof ile (salt okur).
import { createServer } from 'node:net';
import type { CalistirProfili, PortCakismasi } from '@ofis/contracts';
import { portSahibi, type KomutCalistirici } from '../surec/gozlem.js';

export const PORT_TABANI_BASLANGIC = 4100;
export const PROJE_BLOK_BOYU = 10;

/** macOS AirPlay Alıcısı 5000 ve 7000'i tutar: otomatik taban ve kaydırma bu portları seçmez. */
export const AYRILMIS_PORTLAR: ReadonlySet<number> = new Set([5000, 7000]);

/** Projenin kalıcı port tabanı: ofis.yaml `port` ya da `4100 + 10 × sıra` (AirPlay blokları atlanır). */
export function portTabani(yamlPort: number | undefined, sira: number): number {
  if (yamlPort !== undefined) return yamlPort;
  let taban = PORT_TABANI_BASLANGIC + PROJE_BLOK_BOYU * Math.max(0, sira);
  for (const p of AYRILMIS_PORTLAR) if (taban >= p) taban += PROJE_BLOK_BOYU;
  return taban;
}

/**
 * Projelerin kalıcı port tabanları (bulgu 13): açık `port` blokları önce ayrılır; portsuz proje YAML
 * sırasındaki kendi yuvasından (`4100 + 10 × sıra`) başlayıp ilk boş bloğu alır. Çakışma yoksa eski
 * taban değişmez (OAuth callback portu kaymaz); sonuç başlatma sırasından bağımsızdır.
 */
export function portTabanlariDagit(projeler: ReadonlyArray<readonly [string, number | undefined]>): Map<string, number> {
  const sonuc = new Map<string, number>();
  const dolu: number[] = [];
  for (const [id, port] of projeler) {
    if (port === undefined) continue;
    sonuc.set(id, port);
    dolu.push(port);
  }
  projeler.forEach(([id, port], sira) => {
    if (port !== undefined) return;
    for (let k = sira; portTabani(undefined, k) + PROJE_BLOK_BOYU <= 65536; k++) {
      const t = portTabani(undefined, k);
      if (dolu.some(d => Math.abs(d - t) < PROJE_BLOK_BOYU)) continue;
      sonuc.set(id, t);
      dolu.push(t);
      return;
    }
  });
  return sonuc;
}

/**
 * Profilin tercih ettiği port: elle `port.tercih` ve sabit (compose) port önceliklidir;
 * otomatik profilde k. profil `taban + k` kullanır. Portsuz profil → null.
 */
export function tercihPortu(profil: CalistirProfili, k: number, taban: number): number | null {
  if (profil.port === undefined) return null;
  if (profil.kaynak === 'elle' || profil.port.sabit === true) return profil.port.tercih;
  return taban + Math.max(0, k);
}

/** 127.0.0.1'de bind denemesi; bağlanabildiyse port boş. */
export function bindDene(port: number, adres = '127.0.0.1'): Promise<boolean> {
  return new Promise((coz) => {
    const s = createServer();
    s.unref();
    s.once('error', () => coz(false));
    s.listen({ port, host: adres, exclusive: true }, () => s.close(() => coz(true)));
  });
}

export interface PortDenetimi {
  /** Ofisin yönettiği süreçlerin tuttuğu portlar → procId. */
  yonetilen: ReadonlyMap<number, string>;
  calistir: KomutCalistirici;
  /** Testte enjekte edilir. */
  bosMu?: (port: number) => Promise<boolean>;
}

/** Port dolu mu; doluysa kimin tuttuğu (ofis süreci ya da lsof ile yabancı). */
export async function portDenetle(port: number, d: PortDenetimi): Promise<PortCakismasi | null> {
  const procId = d.yonetilen.get(port);
  if (procId !== undefined) return { port, sahip: 'ofis', procId };
  const sahip = await portSahibi(port, d.calistir);
  if (sahip !== null) {
    const komut = sahip.komut?.split('/').pop()?.slice(0, 100);
    return { port, sahip: 'yabanci', pid: sahip.pid, ...(komut ? { komut } : {}) };
  }
  const bos = await (d.bosMu ?? bindDene)(port);
  return bos ? null : { port, sahip: 'yabanci' };
}

export interface PortAtamasi {
  port: number | null;
  cakismalar: PortCakismasi[];
}

/**
 * Tercih edilen port doluysa proje bloğundaki sonraki boş port atanır (blok doluysa blok
 * sonrasına taşar). Sabit portta kaydırma yok: çakışma yalnız bildirilir.
 */
export async function portAta(tercih: number | null, taban: number, sabit: boolean, d: PortDenetimi): Promise<PortAtamasi> {
  if (tercih === null) return { port: null, cakismalar: [] };
  const cakismalar: PortCakismasi[] = [];
  const ilk = await portDenetle(tercih, d);
  if (ilk === null) return { port: tercih, cakismalar };
  cakismalar.push(ilk);
  if (sabit) return { port: tercih, cakismalar };
  const adaylar: number[] = [];
  for (let p = Math.max(tercih + 1, taban); p < taban + PROJE_BLOK_BOYU; p++) adaylar.push(p);
  for (let p = taban; p < Math.min(tercih, taban + PROJE_BLOK_BOYU); p++) adaylar.push(p);
  const tasma = Math.max(taban + PROJE_BLOK_BOYU, tercih + 1);
  for (let p = tasma; p < tasma + 40 && p < 65536; p++) if (!adaylar.includes(p)) adaylar.push(p);
  for (const p of adaylar) {
    if (p === tercih || p < 1024 || AYRILMIS_PORTLAR.has(p)) continue;
    const c = await portDenetle(p, d);
    if (c === null) return { port: p, cakismalar };
    if (cakismalar.length < 15) cakismalar.push(c);
  }
  return { port: null, cakismalar };
}
