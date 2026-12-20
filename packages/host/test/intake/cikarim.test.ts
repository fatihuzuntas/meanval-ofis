import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sirKaydet } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IntakeCikarimi, jsonAyikla } from '../../src/intake/cikarim.js';
import { bosTaslak } from '../../src/intake/taslak.js';
import { LIMIT, SIMDI, bos, cevap, sahteClaude } from './yardimci.js';

let cwd = '';
beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), 'intake-cikarim-')); });
afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

function cikarimi(...siralar: (readonly unknown[])[]) {
  const { query, adaptor } = sahteClaude(...siralar);
  return { query, cikarim: new IntakeCikarimi({ adaptor, hesapId: 'hesap-1', calisanId: 'intake', cwd, simdi: () => SIMDI }) };
}
const girdi = (sonMesaj: string) => ({ taslak: bosTaslak(), gecmis: [], sonMesaj });

describe('IntakeCikarimi', () => {
  it('araçsız profille çalışır: araç yok, ayar kaynağı yok, tek tur, kalkan yok', async () => {
    const { query, cikarim } = cikarimi(cevap(bos({ ozet: 'özet' })));
    const s = await cikarim.cikar(girdi('Ahmet için site'));
    expect(s).toMatchObject({ tur: 'tamam', ozet: 'özet' });
    const o = query.mock.calls[0]?.[0].options;
    expect(o).toMatchObject({
      tools: [], settingSources: [], strictMcpConfig: true, maxTurns: 1, cwd, model: 'haiku',
      settings: { disableClaudeAiConnectors: true, autoMemoryEnabled: false, attribution: false },
    });
    expect(o?.hooks).toBeUndefined();
    expect(o?.canUseTool).toBeUndefined();
    expect(o?.systemPrompt).toContain('Değer uydurma');
    expect(o?.systemPrompt).toContain('EN FAZLA 3 soru');
  });

  it('çıktı çit içinde ya da çevre metinli gelse de ayıklanır', async () => {
    const json = JSON.stringify(bos({ ozet: 'tamam' }));
    expect(jsonAyikla(`Tabii:\n\`\`\`json\n${json}\n\`\`\`\nBitti.`)).toEqual(bos({ ozet: 'tamam' }));
    expect(jsonAyikla('json yok')).toBeUndefined();
    expect(jsonAyikla('{bozuk')).toBeUndefined();
  });

  it('geçersiz çıktıyı bir kez yeniden ister; ikincisi geçerliyse kullanır', async () => {
    const { query, cikarim } = cikarimi(cevap('bu json değil'), cevap(bos({ ozet: 'düzeldi' })));
    const s = await cikarim.cikar(girdi('merhaba'));
    expect(s).toMatchObject({ tur: 'tamam', ozet: 'düzeldi' });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0].prompt).toContain('Önceki çıktın geçersizdi');
  });

  it('şema ihlali (bilinmeyen anahtar, kötü durum) de geçersiz sayılır; iki başarısızlıktan sonra taslak formu', async () => {
    const kotu = cevap({ guncellemeler: [{ alan: 'fiyat', durum: 'belki' }], sorular: [], ozet: '' });
    const { query, cikarim } = cikarimi(kotu, cevap({ ...bos(), fazlalik: 1 }));
    expect(await cikarim.cikar(girdi('x'))).toEqual({ tur: 'form', neden: 'gecersiz' });
    expect(query).toHaveBeenCalledTimes(2); // en çok bir yeniden deneme
  });

  it('limit: yeniden denenmez, başka hesaba geçilmez, form 0 token', async () => {
    const { query, cikarim } = cikarimi(LIMIT);
    expect(await cikarim.cikar(girdi('x'))).toEqual({ tur: 'form', neden: 'limit' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('kanarya sır istemde ve sistem talimatında geçmez; kayıtlı sır ve desen redakte edilir', async () => {
    const KANARYA = 'KANARYA-sir-9f3a7c1e42b8d650';
    sirKaydet(KANARYA);
    const { query, cikarim } = cikarimi(cevap(bos()));
    await cikarim.cikar({
      taslak: bosTaslak(),
      gecmis: [{ rol: 'kullanici', metin: `önceki ${KANARYA}` }],
      sonMesaj: `API_TOKEN=abcdef1234567890zz ve ${KANARYA} ve Authorization: Bearer xyz987654321`,
    });
    const g = query.mock.calls[0]?.[0];
    const hepsi = JSON.stringify({ p: g?.prompt, s: g?.options.systemPrompt });
    expect(hepsi).not.toContain(KANARYA);
    expect(hepsi).not.toContain('abcdef1234567890zz');
    expect(hepsi).not.toContain('xyz987654321');
  });

  it('istem bugünün İstanbul tarihini ve gün adını içerir', async () => {
    const { query, cikarim } = cikarimi(cevap(bos()));
    await cikarim.cikar(girdi('x'));
    expect(query.mock.calls[0]?.[0].prompt).toContain('Bugün: 2026-11-22 (pazar, Europe/Istanbul)');
  });
});
