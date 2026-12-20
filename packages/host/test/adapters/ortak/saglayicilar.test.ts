import { describe, expect, it } from 'vitest';
import { mutlakBin, SAGLAYICILAR } from '../../../src/saglayicilar.js';

describe('sağlayıcı tablosu iskeleti', () => {
  it('üç CLI sağlayıcısı tipli girdiyle tanımlıdır', () => {
    expect(Object.keys(SAGLAYICILAR).sort()).toEqual(['agy', 'claude', 'codex']);
    for (const [id, g] of Object.entries(SAGLAYICILAR)) {
      expect(g.id).toBe(id);
      expect(g.parseEvent('{}')).toEqual([]);
    }
    expect(SAGLAYICILAR.claude.homeEnv).toBe('CLAUDE_CONFIG_DIR');
    expect(SAGLAYICILAR.codex.homeEnv).toBe('CODEX_HOME');
  });
  it('ikili yolu runtime.json’dan mutlak olarak çözer; yoksa/göreliyse fırlatır', () => {
    const rt = { binler: { claude: '/opt/bin/claude', codex: null, agy: 'agy' } };
    expect(SAGLAYICILAR.claude.bin(rt)).toBe('/opt/bin/claude');
    expect(() => SAGLAYICILAR.codex.bin(rt)).toThrow();
    expect(() => SAGLAYICILAR.agy.bin(rt)).toThrow();
    expect(() => mutlakBin({ binler: { x: '/a\n/b' } }, 'x')).toThrow();
  });
});
