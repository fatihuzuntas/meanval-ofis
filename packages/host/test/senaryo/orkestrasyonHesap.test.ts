// Senaryo testleri (docs/senaryolar.md): PLT-05 agy limit sınıflandırması, PLT-06 silinen ek hesabın kesik
// koşusu. Gerçek agy/Codex taşıyıcısı + sahte CLI (tools/sahte-cli), gerçek DB ve orkestra; ağ yok.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgyAdaptor } from '../../src/adapters/agy/index.js';
import { CodexAdaptor } from '../../src/adapters/codex/codexAdaptor.js';
import { kosuHesapDizini } from '../../src/baslat/adaptorler.js';
import { SAHTE_CODEX } from '../adapters/codex/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, type Kurulum } from '../orkestrasyon/yardimci.js';

const SAHTE_AGY = fileURLToPath(new URL('../../../../tools/sahte-cli/bin/agy', import.meta.url));
const DK = 60_000;
let dizin: string;
let k: Kurulum | undefined;
let saat: number;
beforeEach(async () => {
  dizin = await geciciDizin();
  saat = new Date(2026, 10, 23, 10, 0, 0).getTime();
});
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const gorevDurumu = (gorevId: string) => k!.db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId)?.status;
const bitmis = (id: string) => !['kuyrukta', 'basliyor', 'calisiyor'].includes(durum(k!.db, id) ?? '');

/** agy JSONL senaryosu: stdin okunur, init + result basılır. */
async function agySenaryosu(yol: string, sonuc: Record<string, unknown>, cikis = 0): Promise<void> {
  const konusma = 'agy-konusma-1';
  const satirlar = [
    { event: 'init', conversation_id: konusma, init: { model: 'gemini-4-hydrogen-low' } },
    { event: 'result', result: { conversation_id: konusma, ...sonuc } },
  ];
  const adimlar = [{ t: 'stdinOku' }, ...satirlar.map((s) => ({ t: 'stdout', veri: JSON.stringify(s) })), { t: 'cikis', kod: cikis }];
  await writeFile(yol, adimlar.map((a) => JSON.stringify(a)).join('\n'));
}

describe('PLT-05 agy limit sınıflandırması', () => {
  const argvDosyasi = (runId: string) => join(dizin, `argv-${runId}.json`);
  async function agyKur(senaryo: string): Promise<void> {
    const taban = await ofisYaml(dizin);
    const veri = await ofisYaml(dizin, {
      hesaplar: [...taban.hesaplar ?? [], { id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' }],
      calisanlar: [
        { id: 'arastirmaci', oda: 'beyin', rol: 'Araştırmacı', saglayici: 'agy', model: 'gemini-4-hydrogen-low', hesap: 'agy-ana', kalkan: 'kapali' },
        { id: 'denetci', oda: 'beyin', rol: 'Denetçi', saglayici: 'agy', model: 'gemini-4-hydrogen-low', hesap: 'agy-ana', kalkan: 'kapali' },
      ],
    });
    const agy = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } }, ayarDizini: join(dizin, 'ayar'), kosularDizini: join(dizin, 'veri', 'kosular'),
      kaynakOrtam: { PATH: process.env['PATH'] }, ortam: { ek: { SAHTE_SENARYO: senaryo } },
      kosuOrtami: (t) => ({ ek: { SAHTE_ARGV_DOSYASI: argvDosyasi(t.runId) } }),
    });
    k = await kur(dizin, kayit(agy), { saat: () => saat }, veri);
    await k.servis.baslat();
  }

  it('A: RESOURCE_EXHAUSTED limit sayılır, ikinci görev kuyrukta bekler, aynı konuşmayla 2. deneme yapılır', async () => {
    const senaryo = join(dizin, 'agy.jsonl');
    await agySenaryosu(senaryo, { status: 'ERROR', error: 'RESOURCE_EXHAUSTED: quota exceeded' }, 1);
    await agyKur(senaryo);
    const a = await k!.servis.olustur({ calisanId: 'arastirmaci', prompt: 'araştır' });
    await bekle(() => durum(k!.db, a.kosuId) === 'limit_bekliyor', 15_000);
    const b = await k!.servis.olustur({ calisanId: 'denetci', prompt: 'denetle' });
    await new Promise((r) => setTimeout(r, 150));
    expect(durum(k!.db, b.kosuId)).toBe('kuyrukta');
    expect(k!.servis.kota.uygunMu('agy-ana')).toBe(false);

    await agySenaryosu(senaryo, { status: 'SUCCESS', response: 'Tamam' });
    saat += 61 * DK;
    k!.servis.limitDenetle();
    await bekle(() => gorevDurumu(a.gorevId) === 'bitti', 15_000);
    const runlar = k!.db.all<{ id: string; attempt: number; provider: string; session_id: string | null }>(
      'SELECT r.id, r.attempt, r.provider, r.session_id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ? ORDER BY r.attempt', a.gorevId);
    expect(runlar.map((r) => [r.attempt, r.provider, r.session_id])).toEqual([[1, 'agy', 'agy-konusma-1'], [2, 'agy', 'agy-konusma-1']]);
    expect(await readFile(argvDosyasi(runlar[1]!.id), 'utf8')).toContain('"--conversation","agy-konusma-1"');
    await bekle(() => bitmis(b.kosuId), 15_000);
    expect(await readFile(argvDosyasi(b.kosuId), 'utf8')).not.toContain('--conversation');
    expect(k!.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM run WHERE provider <> 'agy'")?.n).toBe(0);
  });

  it('kusur 24 / B: içinde 4290 geçen derleme hatası limit sayılmaz, hesap kilitlenmez', async () => {
    const senaryo = join(dizin, 'agy.jsonl');
    await agySenaryosu(senaryo, { status: 'ERROR', error: 'build failed at src/app.ts:4290' }, 1);
    await agyKur(senaryo);
    const g = await k!.servis.olustur({ calisanId: 'arastirmaci', prompt: 'derle' });
    await bekle(() => bitmis(g.kosuId), 15_000);
    expect(durum(k!.db, g.kosuId)).toBe('hata');
    expect(k!.servis.kota.uygunMu('agy-ana')).toBe(true);
  });
});

describe('PLT-06 silinen ek hesabın kesik koşusu sürdürülemez', () => {
  it('kusur 28: hesap kaldırılıp dizini silinince kosu.devam reddedilir; dizin yeniden oluşmaz', { timeout: 20_000 }, async () => {
    const ekDizin = join(dizin, 'hesaplar', 'codex-ek1');
    await mkdir(ekDizin, { recursive: true });
    const taban = await ofisYaml(dizin);
    const veri = await ofisYaml(dizin, {
      hesaplar: [...taban.hesaplar ?? [], { id: 'codex-ek1', saglayici: 'codex', home: ekDizin }],
      projeler: {
        kukla: { ...taban.projeler!['kukla']!, sorumlu: { ...taban.projeler!['kukla']!.sorumlu!, hesap: 'codex-ek1' } },
      },
    });
    let guncel = veri;
    // uzun-surer.jsonl gibi sinyale dek süren koşu; oturum kimliği thread.started ile gelir.
    const senaryo = join(dizin, 'uzun.jsonl');
    await writeFile(senaryo, [
      { t: 'stdinOku' }, { t: 'stdout', veri: '{"type":"thread.started","thread_id":"codex-oturum"}' },
      { t: 'stdout', veri: '{"type":"turn.started"}' }, { t: 'sinyalBekle' }, { t: 'sinyalCikis', kod: 143 },
    ].map((a) => JSON.stringify(a)).join('\n'));
    const codex = new CodexAdaptor({
      bin: SAHTE_CODEX, kosularDizini: join(dizin, 'veri', 'kosular'), iptalBeklemeMs: 500,
      hesapHome: (id) => kosuHesapDizini(guncel, id),
      kaynakOrtam: { PATH: process.env['PATH'] }, ekOrtam: { SAHTE_SENARYO: senaryo },
    });
    k = await kur(dizin, kayit(codex), { etkin: () => guncel }, veri);
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'kukla', prompt: 'uzun iş' });
    await bekle(() => k!.db.get<{ pid: number | null }>('SELECT pid FROM run WHERE id = ?', g.kosuId)?.pid != null, 15_000);
    await k.servis.durdur(); // host kapanışı → interrupted
    expect(durum(k.db, g.kosuId)).toBe('interrupted');

    // calisan.hesapAta (codex-ana'ya dönüş) + hesap.kaldir {mod:'cikisVeSil'} eşdeğeri.
    guncel = await ofisYaml(dizin);
    await rm(ekDizin, { recursive: true, force: true });
    await k.servis.baslat();
    await expect(k.servis.kosuDevam({ kosuId: g.kosuId })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    await new Promise((r) => setTimeout(r, 200));
    expect(existsSync(ekDizin)).toBe(false);
  });
});
