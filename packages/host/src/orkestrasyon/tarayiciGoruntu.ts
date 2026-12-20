import { randomUUID } from 'node:crypto';
import { closeSync, constants, lstatSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import {
  GorevTarayiciGoruntuParamsSemasi, redact, TARAYICI_GORUNTU_BAYT, TARAYICI_GORUNTU_MIMELERI,
  type GorevTarayiciGoruntuSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { GorevDeposu } from './depo.js';

type Mime = (typeof TARAYICI_GORUNTU_MIMELERI)[number];
type Goruntu = NonNullable<GorevTarayiciGoruntuSonucu['goruntu']>;
type HamGoruntu = { mime: string; b64: string };
type YazilacakGoruntu = { mime: Mime; baytlar: Buffer };
type Yazim = { son: number; zamanlayici: NodeJS.Timeout; sonraki?: YazilacakGoruntu };

const UZANTILAR = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } satisfies Record<Mime, string>;
const RUN_ID = /^[A-Za-z0-9_-]+$/;
const YAZIM_ARALIGI_MS = 1_000;
const BASE64_SINIRI = 4 * Math.ceil(TARAYICI_GORUNTU_BAYT / 3);

interface TarayiciGoruntuSecenekleri {
  db: Db;
  kosularDizini: string;
  kayitModuAcik: () => boolean;
  saat?: () => number;
}

interface TarayiciGoruntuDeposu {
  yaz(runId: string, g: HamGoruntu): void;
  oku(gorevId: string): Promise<GorevTarayiciGoruntuSonucu>;
}

function dosyaYolu(dizin: string, mime: Mime): string {
  return join(dizin, `tarayici-son.${UZANTILAR[mime]}`);
}

function goruntuCoz(g: HamGoruntu): YazilacakGoruntu | undefined {
  const mime = TARAYICI_GORUNTU_MIMELERI.find(m => m === g.mime);
  if (mime === undefined || g.b64.length > BASE64_SINIRI) return undefined;
  const baytlar = Buffer.from(g.b64, 'base64');
  if (baytlar.length === 0 || baytlar.length > TARAYICI_GORUNTU_BAYT) return undefined;
  const kod = baytlar.toString('base64');
  if (g.b64 !== kod && g.b64 !== kod.replace(/=+$/, '')) return undefined;
  return { mime, baytlar };
}

function dizinHazirla(dizin: string): void {
  mkdirSync(dizin, { recursive: true, mode: 0o700 });
  if (!lstatSync(dizin).isDirectory()) throw new Error('Görüntü dizini geçersiz');
}

function dosyayaYaz(kok: string, runId: string, g: YazilacakGoruntu): void {
  dizinHazirla(kok);
  const dizin = join(kok, runId);
  dizinHazirla(dizin);

  const gecici = join(dizin, `.tarayici-son-${randomUUID()}.tmp`);
  const fd = openSync(gecici, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try {
      writeFileSync(fd, g.baytlar);
    } finally {
      closeSync(fd);
    }
    renameSync(gecici, dosyaYolu(dizin, g.mime));
  } finally {
    rmSync(gecici, { force: true });
  }
  for (const mime of TARAYICI_GORUNTU_MIMELERI) {
    if (mime !== g.mime) rmSync(dosyaYolu(dizin, mime), { force: true });
  }
}

// undefined dosya yok, null dosya var ama okunamaz.
async function dosyadanOku(dizin: string, runId: string, mime: Mime): Promise<Goruntu | null | undefined> {
  let dosya;
  try {
    dosya = await open(dosyaYolu(dizin, mime), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    const bilgi = await dosya.stat();
    if (!bilgi.isFile() || bilgi.size === 0 || bilgi.size > TARAYICI_GORUNTU_BAYT) return null;
    const tampon = Buffer.alloc(bilgi.size + 1);
    const { bytesRead } = await dosya.read(tampon, 0, tampon.length, 0);
    if (bytesRead !== bilgi.size) return null;
    return { runId, mime, b64: tampon.subarray(0, bytesRead).toString('base64'), ts: bilgi.mtimeMs };
  } finally {
    await dosya.close();
  }
}

export function tarayiciGoruntuDeposuKur(k: TarayiciGoruntuSecenekleri): TarayiciGoruntuDeposu {
  const gorevler = new GorevDeposu(k.db);
  const saat = k.saat ?? Date.now;
  const yazimlar = new Map<string, Yazim>();
  const kosuyaYazilabilir = (runId: string) => !k.kayitModuAcik() && gorevler.kosuHassasiyeti(runId) === 'is';
  const gorevOkunabilir = (gorevId: string) => !k.kayitModuAcik() &&
    k.db.get<{ sensitivity: string }>('SELECT sensitivity FROM task WHERE id = ?', gorevId)?.sensitivity === 'is';

  function yazVeBekle(runId: string, g: YazilacakGoruntu): void {
    try {
      if (!kosuyaYazilabilir(runId)) return;
      dosyayaYaz(k.kosularDizini, runId, g);
      const yazim: Yazim = {
        son: saat(),
        zamanlayici: setTimeout(() => {
          yazimlar.delete(runId);
          if (yazim.sonraki !== undefined) yazVeBekle(runId, yazim.sonraki);
        }, YAZIM_ARALIGI_MS).unref(),
      };
      yazimlar.set(runId, yazim);
    } catch {
      // Görüntü kaydı koşuyu düşürmez.
    }
  }

  return {
    yaz(runId, g) {
      try {
        if (!RUN_ID.test(runId) || !kosuyaYazilabilir(runId)) return;
        const goruntu = goruntuCoz(g);
        if (goruntu === undefined) return;
        const yazim = yazimlar.get(runId);
        if (yazim !== undefined && saat() - yazim.son < YAZIM_ARALIGI_MS) {
          yazim.sonraki = goruntu;
          return;
        }
        clearTimeout(yazim?.zamanlayici);
        yazimlar.delete(runId);
        yazVeBekle(runId, goruntu);
      } catch {
        // DB, saat veya girdi okunamazsa görüntü yazılmaz.
      }
    },
    async oku(gorevId) {
      try {
        if (!gorevOkunabilir(gorevId) || !(await lstat(k.kosularDizini)).isDirectory()) return { goruntu: null };
        const kosular = k.db.all<{ id: string }>(`SELECT r.id FROM run r JOIN step s ON s.id = r.step_id
          WHERE s.task_id = ? ORDER BY r.rowid DESC`, gorevId);
        for (const { id } of kosular) {
          if (!RUN_ID.test(id)) continue;
          const dizin = join(k.kosularDizini, id);
          const bilgi = await lstat(dizin).catch((e: NodeJS.ErrnoException) => {
            if (e.code === 'ENOENT') return undefined;
            throw e;
          });
          if (!bilgi?.isDirectory()) continue;
          for (const mime of TARAYICI_GORUNTU_MIMELERI) {
            const goruntu = await dosyadanOku(dizin, id, mime);
            if (goruntu !== undefined) return { goruntu: gorevOkunabilir(gorevId) ? goruntu : null };
          }
        }
      } catch {
        // DB veya dosya okunamazsa görüntü verilmez.
      }
      return { goruntu: null };
    },
  };
}

export function tarayiciGoruntuMetoduKaydet(
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>, depo: TarayiciGoruntuDeposu,
): void {
  sunucu.metotKaydet('gorev.tarayiciGoruntu', async params => {
    const p = GorevTarayiciGoruntuParamsSemasi.safeParse(params);
    if (!p.success) throw new IpcHatasi('gecersiz_istek', redact('Parametreler geçersiz'));
    const sonuc = await depo.oku(p.data.gorevId);
    const b64 = sonuc.goruntu?.b64;
    // Çıkış redaksiyonu base64'ü değiştirirse bozuk bir görüntü dönme.
    return b64 !== undefined && redact(b64) !== b64 ? { goruntu: null } : sonuc;
  }, { roller: ['ui'] });
}
