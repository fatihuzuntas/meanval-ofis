// Eski istemci uyumu (astra 6): detached host güncellenip uygulama eski kaldığında e8f18d8 istemcisinin katı
// şemaları yeni host yanıtlarını kabul etmeli. Yeni yetenek ve ek veriler ayrı metotlardan gelir.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { OfisYetenekleriSemasi, YanitSemasi } from '@ofis/contracts';
import { m1aIntakeMetotlariKaydet } from '../../src/intake/rpc.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { tokenOku } from '../../src/ipc/token.js';
import { hostBaslat } from '../../src/main.js';
import { EskiOfisDurumuSemasi } from '../fixtures/eskiIstemci/durum.js';
import { IntakeDurumuSemasi as EskiIntakeDurumuSemasi, IntakeOnizlemeSemasi as EskiOnizlemeSemasi } from '../fixtures/eskiIstemci/intake.js';
import { IntakeBekleyenOturumlarSemasi as EskiBekleyenSemasi } from '../fixtures/eskiIstemci/m1a.js';
import { taslakAc, testKur } from '../intake/m1aYardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

const TOKEN = 'cd'.repeat(32);
let kok = '';
const temizlik: (() => Promise<void> | void)[] = [];
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'eski-istemci-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  rmSync(kok, { recursive: true, force: true });
});

async function bagla(soket: string, token: string) {
  const i = await Istemci.ac(soket);
  temizlik.push(() => { i.soket.destroy(); });
  i.gonder({ protocolVersion: 1, token, rol: 'ui' });
  await i.bekle(1);
  let no = 0;
  return async (method: string, params: unknown) => {
    const id = `c${++no}`;
    i.gonder({ v: 1, id, method, params });
    return YanitSemasi.parse(await i.bul(idIle(id)));
  };
}

/** Yanıt başarılı olmalı ve verilen (eski) şemayla okunabilmeli. */
function oku<T>(yanit: z.infer<typeof YanitSemasi>, sema: z.ZodType<T>): T {
  if (!yanit.ok) throw new Error(`${yanit.hata.kod}: ${yanit.hata.mesaj}`);
  return sema.parse(yanit.result);
}

async function intakeHostu() {
  const f = testKur(kok, async () => new Response('{}', { status: 500 }));
  const { db, kayit } = f.ac();
  const sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), token: TOKEN, hostVersion: 'test' });
  sunucu.kayitModu.sozlukBagla(() => ({}));
  m1aIntakeMetotlariKaydet(sunucu, kayit);
  await sunucu.dinle();
  temizlik.push(async () => { await sunucu.kapat(); db.kapat(); });
  const oturumId = await taslakAc(kayit, { musteriAd: 'Kanarya Ad', email: 'sentetik@example.test' });
  return { sunucu, oturumId, cagir: await bagla(join(kok, 'h.sock'), TOKEN) };
}

describe('e8f18d8 istemcisi yeni host yanıtlarını katı şemalarıyla kabul eder', () => {
  it('ofis.durum yalnız eski alanları taşır (yetenek bayrağı ayrı metotta)', async () => {
    const host = await hostBaslat({ veri: join(kok, 'v'), takmaAdlar: () => ({}) });
    temizlik.push(() => host.kapat());
    const cagir = await bagla(host.yollar.hostSock, await tokenOku(host.yollar.veri));
    expect(oku(await cagir('ofis.durum', {}), EskiOfisDurumuSemasi)).toMatchObject({ kayitModu: false });
    expect(oku(await cagir('ofis.yetenekler', {}), OfisYetenekleriSemasi)).toEqual({ intakeFinansYerel: true });
  });

  it.each([false, true])('intake.baslat/yanitla/onizle ve bekleyen liste (kayıt modu: %s)', async (kayitModu) => {
    const { sunucu, oturumId, cagir } = await intakeHostu();
    sunucu.kayitModu.ayarla(kayitModu);
    oku(await cagir('intake.onizle', { oturumId }), EskiOnizlemeSemasi);
    oku(await cagir('intake.durum', { bekleyen: true }), EskiBekleyenSemasi);
    oku(await cagir('intake.yanitla', { oturumId, alanlar: { telefon: '0555 123 45 67' } }), EskiIntakeDurumuSemasi);
    oku(await cagir('intake.baslat', {}), EskiIntakeDurumuSemasi);
  });
});

describe('yarım taslak verisi ayrı metotlarda', () => {
  it('intake.sorular sıradaki eksik soruları, intake.taslaklar yarım taslakları verir', async () => {
    const { oturumId, cagir } = await intakeHostu();
    const s = await cagir('intake.sorular', { oturumId });
    expect(s.ok && (s.result as { sorular: unknown[] }).sorular.length).toBeGreaterThan(0);
    const t = await cagir('intake.taslaklar', {});
    expect(t.ok && t.result).toMatchObject({ taslaklar: [{ oturumId, etiket: 'Sentetik site' }] });
  });

  it('kayıt modunda taslak etiketi ve gerçek ad çıkmaz; sorular sabit metin', async () => {
    const { sunucu, oturumId, cagir } = await intakeHostu();
    sunucu.kayitModu.ayarla(true);
    const s = await cagir('intake.sorular', { oturumId });
    const t = await cagir('intake.taslaklar', {});
    expect(s.ok && t.ok).toBe(true);
    expect(JSON.stringify([s, t])).not.toMatch(/Kanarya|Sentetik/);
    expect(t.ok && t.result).toMatchObject({ taslaklar: [{ oturumId }] });
  });
});
