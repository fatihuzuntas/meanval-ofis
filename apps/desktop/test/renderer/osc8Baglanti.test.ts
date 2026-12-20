// OSC 8 bağlantı kararı: görünen metin başka host gösteriyorsa düz tıklama açmaz.
import { expect, it } from 'vitest';
import { osc8AcilsinMi } from '../../src/renderer/sekmeler/terminal/osc8Baglanti.js';

it('aynı host düz tıklamayla açılır', () => {
  expect(osc8AcilsinMi('https://github.com/a/b', 'https://github.com/a/b/pull/1', false)).toBe(true);
  expect(osc8AcilsinMi('GitHub.com', 'https://www.github.com/x', false)).toBe(true);
});

it('farklı host düz tıklamada açılmaz, Cmd ile açılır', () => {
  expect(osc8AcilsinMi('https://github.com/a/b', 'https://evil.example/a', false)).toBe(false);
  expect(osc8AcilsinMi('bkz. github.com', 'https://evil.example/', false)).toBe(false);
  expect(osc8AcilsinMi('https://github.com/a/b', 'https://evil.example/a', true)).toBe(true);
});

it('URL gibi durmayan metin düz tıklamayla açılır', () => {
  expect(osc8AcilsinMi('PR #12', 'https://github.com/a/b/pull/12', false)).toBe(true);
  expect(osc8AcilsinMi('', 'http://localhost:3000/', false)).toBe(true);
});

it('geçersiz ya da http(s) dışı uri hiç açılmaz', () => {
  for (const uri of ['bozuk', '', 'javascript:alert(1)', 'file:///etc/passwd']) {
    expect(osc8AcilsinMi('PR #12', uri, false), uri).toBe(false);
    expect(osc8AcilsinMi('PR #12', uri, true), uri).toBe(false);
  }
});
