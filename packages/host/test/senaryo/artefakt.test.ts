// Senaryo SIR-16: Codex görsel koşusundan artifact toplama. Gerçek `hostBaslat` + gerçek Codex taşıyıcısı + sahte CLI
// (sh sarmalayıcı dosyaları koşu içinde yazar); ağ ve gerçek sağlayıcı yok. Toplayıcı zinciri: m3 sonra kancası →
// kosuArtefaktAdaylari → ArtifactToplayici → artifact.created olayı.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { tokenOku } from '../../src/ipc/token.js';
import type { CalisanHost } from '../../src/main.js';
import { hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

vi.setConfig({ testTimeout: 60_000 });

const SAHTE_CODEX = fileURLToPath(new URL('../../../../tools/sahte-cli/bin/codex', import.meta.url));
const OTURUM = 'codex-oturum-1';
type Sonuc = Record<string, unknown>;

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'sa16-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

/** Geçerli PNG başlığı; `ek` baytı içeriği (hash) ayırır. */
function png(w: number, h: number, ek: number): Buffer {
  const b = Buffer.alloc(49, ek);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

const ARTIFACT_OLAYI = (c: Sonuc): boolean => c['tur'] === 'olay' && (c['olay'] as Sonuc)['type'] === 'artifact.created';

interface Ortam { host: CalisanHost; cagir: (m: string, p?: unknown) => Promise<Sonuc>; olaylar: () => Sonuc[];
  proje: string; ciktilar: string; sec: (mod: 'basari' | 'hata') => Promise<void>; db: ReturnType<typeof dbAc> }

async function ortamKur(): Promise<Ortam> {
  const home = join(kok, 'codex-home');
  const oturumDizini = join(home, 'generated_images', OTURUM);
  const kaynak = join(kok, 'kaynak');
  await mkdir(oturumDizini, { recursive: true });
  await mkdir(kaynak);
  await writeFile(join(kaynak, 'a.png'), png(64, 32, 1));
  await writeFile(join(kaynak, 'b.png'), png(10, 10, 2));
  await writeFile(join(kaynak, 'c.png'), png(20, 20, 3));
  // Koşu penceresinden önce kalmış oturum dosyası: aday olmamalı.
  const eski = join(oturumDizini, 'eski.png');
  await writeFile(eski, png(5, 5, 9));
  const gecmis = new Date(Date.now() - 3_600_000);
  await utimes(eski, gecmis, gecmis);

  const k = await kurulumHazirla(kok, (proje) => `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: codex-ek, saglayici: codex, home: ${home}}
odalar:
  - {id: satis, ad: Satış}
projeler:
  gorsel: {kurum: meanval, durum: aktif, yol: ${proje}, port: 4100}
calisanlar:
  - {id: kodcu, oda: satis, rol: Görselci, saglayici: codex, model: gpt-6.1-terra, hesap: codex-ek, kalkan: kapali}
telegram: {etkin: false}
`);
  // Senaryolar: tamam (oturum + file_change), hata (aynı dosyalar, sıfırdan farklı çıkış).
  const adim = (veri: object): string => JSON.stringify({ t: 'stdout', veri: JSON.stringify(veri) });
  const bas = [JSON.stringify({ t: 'stdinOku' }), adim({ type: 'thread.started', thread_id: OTURUM }), adim({ type: 'turn.started' })];
  const dosyaOlayi = adim({ type: 'item.completed', item: { id: 'i1', type: 'file_change', status: 'completed', changes: [{ path: 'ekran.png', kind: 'update' }] } });
  const mesaj = adim({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Görseller hazır' } });
  const bitis = adim({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
  await writeFile(join(kok, 'basari.jsonl'), [...bas, dosyaOlayi, mesaj, bitis, JSON.stringify({ t: 'cikis', kod: 0 })].join('\n'));
  await writeFile(join(kok, 'hata.jsonl'), [...bas, dosyaOlayi, JSON.stringify({ t: 'stderr', veri: 'sentetik hata' }), JSON.stringify({ t: 'cikis', kod: 1 })].join('\n'));
  const bin = join(kok, 'sahte-codex');
  await writeFile(bin, [
    '#!/bin/sh', `K='${kok}'`, 'export SAHTE_SENARYO="$K/$(cat "$K/mod").jsonl"',
    `O='${oturumDizini}'`,
    'cp "$K/kaynak/a.png" "$O/a.png"',            // oturum görseli
    'cp "$K/kaynak/a.png" "$O/a-kopya.png"',      // aynı hash: bir kez toplanır
    'cp "$K/kaynak/b.png" ekran.png',   // bildirilen proje dosyası
    'cp "$K/kaynak/c.png" dis-surec.png', // bildirilmeyen dış süreç dosyası
    `exec '${SAHTE_CODEX}' "$@"`, '',
  ].join('\n'), { mode: 0o700 });

  const s = sahteleriKur();
  const host = await hostAc(hostSecenekleri(k, s, { servis: { ...hostSecenekleri(k, s).servis, runtime: { binler: { codex: bin } } } }), temizlik);
  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  let n = 0;
  const cagir = async (method: string, params: unknown = {}): Promise<Sonuc> => {
    const id = `r${++n}`;
    i.gonder({ v: 1, id, method, params });
    return (await i.bul(idIle(id))) as Sonuc;
  };
  await ilkKurulumuOnayla(cagir);
  const db = dbAc(host.yollar.ofisDb);
  temizlik.push(() => db.kapat());
  return {
    host, cagir, db, proje: k.proje, ciktilar: join(host.yollar.veri, 'ciktilar'),
    olaylar: () => i.satirlar.filter((s): s is Sonuc => typeof s === 'object' && s !== null && ARTIFACT_OLAYI(s as Sonuc)),
    sec: (mod) => writeFile(join(kok, 'mod'), mod),
  };
}

const gorevBitir = async (o: Ortam, kosuId: string, beklenen: string): Promise<void> => {
  await vi.waitFor(() => expect(o.db.get<{ status: string }>('SELECT status FROM run WHERE id = ?', kosuId)?.status).toBe(beklenen), { timeout: 20_000 });
};

describe('SIR-16 Codex görsel koşusundan artifact toplama', () => {
  it('yalnız oturum görseli ve bildirilen proje dosyası toplanır; kopya 0600, aynı hash bir kez, olayda yol yok', async () => {
    const o = await ortamKur();
    await o.sec('basari');
    expect(await o.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    const g = await o.cagir('gorev.olustur', { calisanId: 'kodcu', prompt: 'Görsel üret' });
    expect(g).toMatchObject({ ok: true });
    const { gorevId, kosuId } = g['result'] as { gorevId: string; kosuId: string };
    await gorevBitir(o, kosuId, 'bitti');
    await vi.waitFor(() => expect(o.db.all('SELECT 1 FROM artifact').length).toBeGreaterThan(0), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 300)); // fazladan toplama olursa görünsün

    const satirlar = o.db.all<{ run_id: string; source_path: string; local_path: string; mime: string; size: number; hash: string; width: number; provider: string }>(
      'SELECT run_id, source_path, local_path, mime, size, hash, width, provider FROM artifact ORDER BY width');
    // a.png + a-kopya.png tek kayıt; ekran.png; dis-surec.png ve eski.png yok.
    expect(satirlar.map((s) => s.hash).sort()).toEqual([sha(png(10, 10, 2)), sha(png(64, 32, 1))].sort());
    expect(satirlar.map((s) => [s.width, s.mime, s.provider, s.run_id])).toEqual([
      [10, 'image/png', 'codex', kosuId], [64, 'image/png', 'codex', kosuId],
    ]);
    expect(satirlar.some((s) => /dis-surec|eski/.test(s.source_path))).toBe(false);
    expect(satirlar.find((s) => s.width === 10)?.source_path.endsWith('/ekran.png')).toBe(true);
    expect(satirlar.find((s) => s.width === 64)?.source_path).toContain(`generated_images/${OTURUM}/`);

    for (const s of satirlar) {
      expect(s.local_path.startsWith(join(await realpath(o.ciktilar), gorevId, 'assets'))).toBe(true);
      expect((await stat(s.local_path)).mode & 0o777).toBe(0o600);
    }

    // Olay: yalnız kimlik, tür, boyut; yol ya da dosya adı taşımaz.
    await vi.waitFor(() => expect(o.olaylar()).toHaveLength(2));
    const metin = JSON.stringify(o.olaylar());
    expect(metin).not.toMatch(/sourcePath|localPath|ekran|a\.png|codex-home|sa16-/);
    expect(o.olaylar().map((c) => (c['olay'] as Sonuc)['runId'])).toEqual([kosuId, kosuId]);
  });

  it('aynı görev tekrar koşturulunca tekilleştirme koşu başınadır: ikinci koşu kendi kopyalarını toplar', async () => {
    const o = await ortamKur();
    await o.sec('basari');
    expect(await o.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    const koslar: string[] = [];
    for (let n = 1; n <= 2; n++) {
      const g = await o.cagir('gorev.olustur', { calisanId: 'kodcu', prompt: 'Görsel üret' });
      expect(g).toMatchObject({ ok: true });
      const { kosuId } = g['result'] as { kosuId: string };
      koslar.push(kosuId);
      await gorevBitir(o, kosuId, 'bitti');
      await vi.waitFor(() => expect(o.db.all('SELECT 1 FROM artifact WHERE run_id = ?', kosuId)).toHaveLength(2), { timeout: 10_000 });
    }
    await new Promise((r) => setTimeout(r, 300));
    // Her koşuda aynı iki hash tam bir kez; koşular arası tekilleştirme yok (ürün tasarımı: depo `hashVarMi(runId, hash)`).
    for (const kosu of koslar) {
      const h = o.db.all<{ hash: string }>('SELECT hash FROM artifact WHERE run_id = ?', kosu).map((r) => r.hash).sort();
      expect(h).toEqual([sha(png(10, 10, 2)), sha(png(64, 32, 1))].sort());
    }
    expect(o.db.all('SELECT 1 FROM artifact')).toHaveLength(4);
    expect(o.olaylar()).toHaveLength(4);
  });

  it('hata ile biten koşuda toplama yapılmaz', async () => {
    const o = await ortamKur();
    await o.sec('hata');
    expect(await o.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    const g = await o.cagir('gorev.olustur', { calisanId: 'kodcu', prompt: 'Görsel üret' });
    const { kosuId } = g['result'] as { kosuId: string };
    await gorevBitir(o, kosuId, 'hata');
    await new Promise((r) => setTimeout(r, 400));
    expect(o.db.all('SELECT 1 FROM artifact')).toEqual([]);
    expect(o.olaylar()).toEqual([]);
  });

  it('kayıt modunda artifact olayı yol, gerçek ad ve proje adı taşımaz', async () => {
    const o = await ortamKur();
    await o.sec('basari');
    o.host.sunucu.kayitModu.ayarla(true);
    expect(await o.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    const g = await o.cagir('gorev.olustur', { calisanId: 'kodcu', prompt: 'Görsel üret' });
    const { kosuId } = g['result'] as { kosuId: string };
    await gorevBitir(o, kosuId, 'bitti');
    await vi.waitFor(() => expect(o.olaylar().length).toBeGreaterThan(0), { timeout: 10_000 });
    const metin = JSON.stringify(o.olaylar());
    expect(metin).not.toMatch(/sourcePath|localPath|ekran\.png|a\.png|codex-home|sa16-|gorsel|meanval|codex-ek/i);
    // Kayıt modunda yük yalnız tür ve koşu kimliği; mime, boyut, tür ve artifact kimliği düşer.
    for (const c of o.olaylar()) expect(Object.keys(c['olay'] as Sonuc).sort()).toEqual(['id', 'runId', 'ts', 'type']);
  });
});
