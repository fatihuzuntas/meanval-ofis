import { describe, expect, it } from 'vitest';
import { KosuOlayiSemasi } from '@ofis/contracts';
import { Normalizer, OlayGecersizHatasi } from '../../../src/adapters/ortak/normalizer.js';

const SIR = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';

function yeni(): Normalizer {
  return new Normalizer({ provider: 'claude', accountId: 'h1', runId: 'r1', simdi: () => 1234 });
}

describe('normalizer', () => {
  it('seq 0dan artar, ts ve kimlikleri atar, şemaya uyar', () => {
    const n = yeni();
    const a = n.normalle({ type: 'started' });
    const b = n.normalle({ type: 'text', text: 'merhaba' });
    expect([a.seq, b.seq]).toEqual([0, 1]);
    expect(b).toMatchObject({ provider: 'claude', accountId: 'h1', runId: 'r1', ts: 1234 });
    expect(KosuOlayiSemasi.safeParse(b).success).toBe(true);
  });
  it('oturum kimliği ayarlanınca sonraki olaylara girer', () => {
    const n = yeni();
    expect(n.normalle({ type: 'started' }).sessionId).toBeUndefined();
    n.oturumAyarla('s-9');
    expect(n.normalle({ type: 'text', text: 'x' }).sessionId).toBe('s-9');
  });
  it('çıkışta sırları redakte eder (metin, özet, rapor, hata)', () => {
    const n = yeni();
    const olaylar = [
      n.normalle({ type: 'text', text: `anahtar ${SIR}` }),
      n.normalle({ type: 'tool_use', phase: 'start', kind: 'command', ad: 'Bash', ozet: `ANTHROPIC_API_KEY=${SIR}` }),
      n.normalle({ type: 'done', rapor: `bitti ${SIR}` }),
      n.normalle({ type: 'error', mesaj: `Authorization: Bearer ${SIR}`, kurtarilabilir: false }),
    ];
    expect(JSON.stringify(olaylar)).not.toContain(SIR);
    expect(JSON.stringify(olaylar)).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
  });
  it('geçersiz gövdeyi reddeder ve seq ilerlemez', () => {
    const n = yeni();
    expect(() => n.normalle({ type: 'usage', in: -1, out: 0 })).toThrow(OlayGecersizHatasi);
    expect(n.normalle({ type: 'started' }).seq).toBe(0);
  });
  it('şema alanları ayıklamadan önce kişisel alanı reddeder', () => {
    const n = yeni();
    const govde = { type: 'text' as const, text: 'KANARYA', sinif: 'saglik' };
    expect(() => n.normalle(govde)).toThrow('kişisel alan');
    expect(n.normalle({ type: 'text', text: 'iş metni' }).seq).toBe(0);
  });
  it('S1-S3 ek alanlarını korur', () => {
    const n = yeni();
    const o = n.normalle({ type: 'tool_use', phase: 'end', kind: 'command', ad: 'Bash', ozet: 'ls', ok: false, araId: 't1', reddedildi: true });
    expect(o).toMatchObject({ araId: 't1', reddedildi: true });
    const d = n.normalle({ type: 'done', rapor: '', reddedilenler: ['command:Bash'] });
    expect(d).toMatchObject({ reddedilenler: ['command:Bash'] });
  });
});
