import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KosuOlayi } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AgyAdaptor } from '../../../src/adapters/agy/agyAdaptor.js';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import { CodexAdaptor } from '../../../src/adapters/codex/codexAdaptor.js';
import { BellekAnahtarSaglayici } from '../../../src/kisisel/anahtar.js';
import { kasaAc } from '../../../src/kisisel/kasa.js';
import { BASLANGIC, SONUC, sahteQuery } from '../claude/yardimci.js';
import { SAHTE_CODEX, tanim } from '../codex/yardimci.js';

const KANARYA = 'S14-KANARYA-ILAC-7f3a';
const SAHTE_AGY = fileURLToPath(new URL('../../../../../tools/sahte-cli/bin/agy', import.meta.url));
let dizin: string;
let alan: unknown;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'adaptor-kanarya-'));
  const kasa = kasaAc({ yollar: { ortam: { OFIS_VERI_DIZINI: dizin } }, anahtarSaglayici: new BellekAnahtarSaglayici() });
  try {
    kasa.planEkle({ dilim: 'sabah', zamanlama: { saat: '08:00' }, saglik: { ad: KANARYA } });
    alan = kasa.panelGorunumu()[0]?.saglik;
    expect(alan).toEqual({ sinif: 'saglik', deger: { ad: KANARYA } });
  } finally {
    kasa.kapat();
  }
});
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

it.each(['codex', 'agy'] as const)('%s CLI ve raw çıkışlarında kasa kanaryasını engeller', async provider => {
  const senaryo = join(dizin, 'senaryo.jsonl');
  const gozlem = join(dizin, 'kanarya.json');
  const kosularDizini = join(dizin, 'kosular');
  const mesaj = (metin: string) => provider === 'codex'
    ? { type: 'item.completed', item: { type: 'agent_message', text: metin } }
    : { event: 'step_update', step_update: { step_type: 'agent_response', text_delta: metin } };
  const olaylar: KosuOlayi[] = [];
  const ek = { SAHTE_SENARYO: senaryo, SAHTE_KANARYA: KANARYA, SAHTE_KANARYA_DOSYASI: gozlem };
  const adaptor = provider === 'codex'
    ? new CodexAdaptor({ bin: SAHTE_CODEX, kosularDizini, ekOrtam: ek })
    : new AgyAdaptor({ runtime: { binler: { agy: SAHTE_AGY } }, kosularDizini, ortam: { ek } });
  const t = tanim({ cwd: dizin, kalkan: false });
  const isMetni = 'İş metni';
  await writeFile(senaryo, [
    { t: 'stdinOku' },
    { t: 'stdout', veri: JSON.stringify(mesaj(isMetni)) },
    { t: 'stdout', veri: JSON.stringify({ ...mesaj(KANARYA), alan }) },
    ...(provider === 'codex' ? [{ t: 'stdout', veri: '{"type":"turn.completed"}' }] : []),
    { t: 'stderr', veri: KANARYA.slice(0, 10) },
    { t: 'stderr', veri: KANARYA.slice(10) },
    { t: 'cikis', kod: 0 },
  ].map(a => JSON.stringify(a)).join('\n'));

  const engellenen = { ...t, prompt: KANARYA, alan };
  expect(await adaptor.baslat(engellenen, o => olaylar.push(o)).bitti).toMatchObject({ durum: 'hata' });
  await expect(readFile(gozlem, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  const sonuc = await adaptor.baslat(t, o => olaylar.push(o)).bitti;
  expect(sonuc.durum).toBe('tamam');
  expect(JSON.parse(await readFile(gozlem, 'utf8'))).toEqual({ stdin: false, argv: false, env: false });
  expect(olaylar.filter(o => o.type === 'text').map(o => o.text)).toEqual([isMetni]);
  expect(JSON.stringify(sonuc)).not.toContain(KANARYA);
  const ham = await readFile(join(kosularDizini, t.runId, 'raw.jsonl'), 'utf8');
  expect(ham).toContain(isMetni);
  expect(ham).not.toContain(KANARYA);
  expect(ham).not.toContain('"k":"stderr"');
});

it('Claude query girdisini ve SDK’dan yayımlanan olayları sınıf kaybına karşı korur', async () => {
  const mesaj = (text: string) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  const { query } = sahteQuery([BASLANGIC, mesaj('İş metni'), { ...mesaj(KANARYA), alan }, SONUC]);
  const adaptor = new ClaudeAdaptor({ query });
  const t = tanim();
  const engellenen = { ...t, prompt: KANARYA, ekTalimat: KANARYA, alan };
  const olaylar: KosuOlayi[] = [];
  expect(await adaptor.baslat(engellenen, o => olaylar.push(o)).bitti).toMatchObject({ durum: 'hata' });
  expect(query).not.toHaveBeenCalled();
  expect(await adaptor.baslat(t, o => olaylar.push(o)).bitti).toMatchObject({ durum: 'tamam' });
  expect(query).toHaveBeenCalledOnce();
  expect(query.mock.calls[0]?.[0]).toMatchObject({ prompt: t.prompt, options: { systemPrompt: { append: t.ekTalimat } } });
  expect(JSON.stringify(query.mock.calls)).not.toContain(KANARYA);
  expect(olaylar.filter(o => o.type === 'text').map(o => o.text)).toEqual(['İş metni']);
});
