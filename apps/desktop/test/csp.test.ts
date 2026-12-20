import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cspMetni, metaCspMetni, pencereIzniVerilirMi } from '../src/ortak/csp.js';

function yonergeHaritasi(metin: string): Map<string, string> {
  return new Map(
    metin.split('; ').map((satir) => {
      const bosluk = satir.indexOf(' ');
      return [satir.slice(0, bosluk), satir.slice(bosluk + 1)];
    }),
  );
}

describe('CSP', () => {
  it('üretim politikası sabit; başlık ve meta aynı kaynaktan üretilir', () => {
    const beklenen =
      "default-src 'self'; script-src 'self'; style-src 'self'; style-src-elem 'self' 'unsafe-inline'; "
      + "style-src-attr 'unsafe-inline'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
    expect(cspMetni()).toBe(beklenen);
    expect(metaCspMetni()).toBe(beklenen.replace("; frame-ancestors 'none'", ''));
    expect(metaCspMetni()).not.toContain('frame-ancestors');
  });

  it("script-src değişmedi; stil öğesi ve özniteliği gevşetildi", () => {
    const yonergeler = yonergeHaritasi(cspMetni());
    expect(yonergeler.get('script-src')).toBe("'self'");
    expect(yonergeler.get('style-src')).toBe("'self'");
    expect(yonergeler.get('style-src-elem')).toBe("'self' 'unsafe-inline'");
    expect(yonergeler.get('style-src-attr')).toBe("'unsafe-inline'");
    expect(cspMetni()).not.toContain('unsafe-eval');
    for (const [ad, deger] of yonergeler) {
      if (ad !== 'style-src-elem' && ad !== 'style-src-attr') expect(deger, ad).not.toContain('unsafe');
    }
  });

  it('meta politikası ve xterm DOM çizicisi stil özniteliğini kullanır', () => {
    for (const metin of [cspMetni(), metaCspMetni()]) {
      const yonergeler = yonergeHaritasi(metin);
      expect(yonergeler.get('style-src-attr')).toBe("'unsafe-inline'");
      expect(yonergeler.get('script-src')).not.toContain('unsafe-inline');
    }
    const require = createRequire(import.meta.url);
    const paket = dirname(dirname(require.resolve('@xterm/xterm')));
    const kaynak = readFileSync(resolve(paket, 'src/browser/renderer/dom/DomRendererRowFactory.ts'), 'utf8');
    expect(kaynak).toMatch(/setAttribute\(['"]style['"]/);
  });

  it('blob: yalnız img-src içinde', () => {
    const metin = cspMetni();
    expect(metin).toContain("img-src 'self' blob:");
    expect(metin.replace("img-src 'self' blob:", '')).not.toContain('blob:');
  });

  it('geliştirmede yalnız önsöz özeti ve HMR websocket eklenir; script-src içinde unsafe-* yok', () => {
    const metin = cspMetni({ koken: 'http://127.0.0.1:5173/', betikOzeti: `sha256-${'A'.repeat(43)}=` });
    const yonergeler = yonergeHaritasi(metin);
    expect(yonergeler.get('script-src')).toBe(`'self' 'sha256-${'A'.repeat(43)}='`);
    expect(yonergeler.get('script-src')).not.toContain('unsafe');
    expect(yonergeler.get('style-src')).toBe("'self'");
    expect(yonergeler.get('style-src-attr')).toBe("'unsafe-inline'");
    expect(yonergeler.get('connect-src')).toBe("'self' ws://127.0.0.1:5173");
  });

  it('pencere izinlerinden yalnız panoya yazma açık', () => {
    expect(pencereIzniVerilirMi('clipboard-sanitized-write')).toBe(true);
    for (const izin of ['clipboard-read', 'media', 'notifications', 'geolocation', 'openExternal', 'fullscreen', '']) {
      expect(pencereIzniVerilirMi(izin)).toBe(false);
    }
  });
});
