// Bulgu tekOrnek.ts:56 (3. tur): `/bin/ps` eşzamanlı spawn hatası Promise reddi değil null olur.
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({
  execFile: () => {
    throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
  },
}));

const { surecBaslangici } = await import('../src/tekOrnek.js');

describe('surecBaslangici', () => {
  it('execFile eşzamanlı fırlatırsa null döner', async () => {
    await expect(surecBaslangici(process.pid)).resolves.toBeNull();
  });
});
