// Claude alt ajan, iş akışı ve görev ilerlemesi eşlemesi (canlı akış için üst kimlik ve ilerleme satırı).
import { KosuOlayiSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { ClaudeOlayEsleyici, ILERLEME_ARALIGI_MS } from '../../../src/adapters/claude/olay.js';
import { Normalizer } from '../../../src/adapters/ortak/normalizer.js';

const SIR = 'sk-ant-api03-SAHTEsahteSAHTEsahte1234567890';

function kur() {
  let simdi = 1000;
  const esleyici = new ClaudeOlayEsleyici(undefined, undefined, undefined, undefined, () => simdi);
  return {
    esle: (m: unknown) => esleyici.esle(m),
    ilerlet: (ms: number) => { simdi += ms; },
  };
}

const ilerleme = (gorev: string, ek: Record<string, unknown> = {}) => ({
  type: 'system', subtype: 'task_progress', task_id: gorev, description: 'Depoyu tara',
  usage: { total_tokens: 1200, tool_uses: 3, duration_ms: 10 }, last_tool_name: 'Grep', ...ek,
});

describe('Claude alt ajan araçları', () => {
  it('alt ajan içindeki araç başlangıç ve bitişte üst araç kimliğini taşır', () => {
    const { esle } = kur();
    expect(esle({
      type: 'assistant', parent_tool_use_id: 'tu-agent',
      message: { content: [{ type: 'tool_use', id: 'tu-ic', name: 'Read', input: { file_path: 'a.ts' } }] },
    })).toEqual([{ type: 'tool_use', phase: 'start', ad: 'Read', kind: 'read', ozet: 'a.ts', araId: 'tu-ic', ustAraId: 'tu-agent' }]);
    expect(esle({
      type: 'user', parent_tool_use_id: 'tu-agent',
      message: { content: [{ type: 'tool_result', tool_use_id: 'tu-ic' }] },
    })).toEqual([{ type: 'tool_use', phase: 'end', ad: 'Read', kind: 'read', ozet: 'a.ts', ok: true, araId: 'tu-ic', ustAraId: 'tu-agent' }]);
  });

  it('ana iş parçacığındaki araç üst kimlik taşımaz', () => {
    const { esle } = kur();
    const [olay] = esle({
      type: 'assistant', parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Agent', input: { description: 'Tara' } }] },
    });
    expect(olay).toMatchObject({ kind: 'subagent', araId: 'tu-1' });
    expect(olay).not.toHaveProperty('ustAraId');
  });
});

describe('Claude alt ajan yapılacakları', () => {
  it('alt ajanın TodoWrite listesi üst kimliği taşır, ana listeninki taşımaz', () => {
    const { esle } = kur();
    const todo = (ust: string | null) => esle({
      type: 'assistant', parent_tool_use_id: ust,
      message: { content: [{ type: 'tool_use', id: `tw-${ust ?? 'kok'}`, name: 'TodoWrite', input: { todos: [{ content: 'X', status: 'pending' }] } }] },
    }).find((o) => o.type === 'bilgi');
    const alt = todo('tu-agent');
    expect(alt).toMatchObject({ type: 'bilgi', tur: 'yapilacaklar', ustAraId: 'tu-agent' });
    expect(KosuOlayiSemasi.safeParse({ ...alt, ts: 1, provider: 'claude', accountId: 'h', runId: 'r', seq: 0 }).data).toMatchObject({ ustAraId: 'tu-agent' });
    expect(todo(null)).not.toHaveProperty('ustAraId');
  });
});

describe('Claude görev başlangıcı', () => {
  it('iş akışı adını redakte edip ad ve akisAdi yapar, üst kimlik araç çağrısıdır', () => {
    const { esle } = kur();
    const olaylar = esle({
      type: 'system', subtype: 'task_started', task_id: 'g-1', tool_use_id: 'tu-wf', parent_task_id: 'g-0',
      task_type: 'local_workflow', workflow_name: `spec ${SIR}`, description: 'Akış',
    });
    expect(olaylar).toHaveLength(1);
    const [olay] = olaylar;
    expect(olay).toMatchObject({ type: 'tool_use', phase: 'start', kind: 'subagent', araId: 'g-1', ustAraId: 'tu-wf', ozet: 'Akış' });
    expect(JSON.stringify(olay)).not.toContain(SIR);
    expect(olay && olay.type === 'tool_use' ? olay.akisAdi : undefined).toMatch(/^spec /);
    expect(olay && olay.type === 'tool_use' ? olay.ad : undefined).toBe(olay && olay.type === 'tool_use' ? olay.akisAdi : '');
  });

  it('alt ajan türünü ad yapar; araç çağrısı yoksa üst görev kimliği kullanılır', () => {
    const { esle } = kur();
    const [olay] = esle({
      type: 'system', subtype: 'task_started', task_id: 'g-2', parent_task_id: 'g-1',
      task_type: 'local_agent', subagent_type: 'Explore', description: 'Ara',
    });
    expect(olay).toEqual({ type: 'tool_use', phase: 'start', araId: 'g-2', ad: 'Explore', kind: 'subagent', ozet: 'Ara', ustAraId: 'g-1' });
  });

  it('görev bitişi başlangıçtaki üst kimliği ve akış adını taşır; şemaya uyar', () => {
    const { esle } = kur();
    esle({ type: 'system', subtype: 'task_started', task_id: 'g-3', tool_use_id: 'tu-3', task_type: 'local_workflow', workflow_name: 'spec' });
    const [bitis] = esle({ type: 'system', subtype: 'task_updated', task_id: 'g-3', patch: { status: 'completed' } });
    expect(bitis).toMatchObject({ phase: 'end', araId: 'g-3', ustAraId: 'tu-3', akisAdi: 'spec', ad: 'spec', ok: true });
    const normalizer = new Normalizer({ provider: 'claude', accountId: 'h', runId: 'r', simdi: () => 1 });
    expect(KosuOlayiSemasi.safeParse(normalizer.normalle(bitis!)).success).toBe(true);
  });
});

describe('Claude görev ilerlemesi', () => {
  it('ilerleme satırını kurar ve görev kimliğiyle bilgi olayı üretir', () => {
    const { esle } = kur();
    expect(esle(ilerleme('g-1'))).toEqual([
      { type: 'bilgi', tur: 'ilerleme', araId: 'g-1', metin: 'Depoyu tara · son: Grep · 3 araç · 1200 token' },
    ]);
  });

  it('yalnız var olan parçaları yazar, redakte eder ve 300 karakterle sınırlar', () => {
    const { esle } = kur();
    const [kisa] = esle({ type: 'system', subtype: 'task_progress', task_id: 'g-1', description: 'Yalnız açıklama' });
    expect(kisa).toMatchObject({ metin: 'Yalnız açıklama' });
    const [uzun] = esle(ilerleme('g-2', { description: `${SIR} ${'x'.repeat(400)}` }));
    const metin = uzun && uzun.type === 'bilgi' ? uzun.metin : '';
    expect(metin).not.toContain(SIR);
    expect(metin).toHaveLength(300);
    expect(esle({ type: 'system', subtype: 'task_progress', task_id: 'g-3' })).toEqual([]);
    expect(esle(ilerleme(''))).toEqual([]);
  });

  it('görev başına 5 sn kısar ve aynı metni tekrarlamaz', () => {
    const { esle, ilerlet } = kur();
    expect(esle(ilerleme('g-1'))).toHaveLength(1);
    ilerlet(ILERLEME_ARALIGI_MS - 1);
    expect(esle(ilerleme('g-1', { last_tool_name: 'Read' }))).toEqual([]);
    expect(esle(ilerleme('g-2'))).toHaveLength(1);
    ilerlet(1);
    expect(esle(ilerleme('g-1'))).toEqual([]);
    expect(esle(ilerleme('g-1', { last_tool_name: 'Read' }))).toMatchObject([{ metin: expect.stringContaining('son: Read') }]);
  });

  it('görev bitince ilerleme durumu temizlenir', () => {
    const { esle } = kur();
    esle({ type: 'system', subtype: 'task_started', task_id: 'g-1', task_type: 'local_agent' });
    expect(esle(ilerleme('g-1'))).toHaveLength(1);
    expect(esle({ type: 'system', subtype: 'task_notification', task_id: 'g-1', status: 'completed' })).toHaveLength(1);
    expect(esle(ilerleme('g-1'))).toHaveLength(1);
  });
});
