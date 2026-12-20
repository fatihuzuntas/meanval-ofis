// Amblem PNG parçası sahne parçasından ayrıdır (astra bulgu 8): `SahneTuvali` (tembel sahne parçası) statik kapanışında
// amblem varlık modülü ve doku üreticisi yoktur; yalnız `dom/amblemYukle.ts` içindeki `import()` ile ayrı Vite parçası
// olarak, kayıt modu kapalıyken istenir. Kaynak metinden okunur; derleme gerekmez.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const KOK = fileURLToPath(new URL('../../src/renderer/', import.meta.url));

/** Göreli statik içe aktarımların (`import … from`, `export … from`, yan etki) kapanışı; `import()` dahil değil. */
function statikKapanis(giris: string): Set<string> {
  const goruldu = new Set<string>();
  const yigin = [giris];
  while (yigin.length > 0) {
    const dosya = yigin.pop();
    if (dosya === undefined || goruldu.has(dosya)) continue;
    goruldu.add(dosya);
    const metin = readFileSync(dosya, 'utf8');
    const desen = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm;
    for (const m of metin.matchAll(desen)) {
      const yol = resolve(dirname(dosya), (m[1] ?? '').replace(/\?.*$/, ''));
      const aday = yol.endsWith('.js') ? [yol.replace(/\.js$/, '.ts'), yol.replace(/\.js$/, '.tsx')] : [yol];
      for (const a of aday) {
        try {
          readFileSync(a);
          yigin.push(a);
          break;
        } catch {
          // Diğer uzantıyı dene.
        }
      }
    }
  }
  return goruldu;
}

describe('amblem parçası', () => {
  it('sahne parçasının statik kapanışında amblem PNG modülü ve doku üreticisi yok', () => {
    const kapanis = [...statikKapanis(resolve(KOK, 'sahne/SahneTuvali.tsx'))].map((f) => f.slice(KOK.length));
    expect(kapanis).toContain('sahne/SahneIcerigi.tsx');
    expect(kapanis).toContain('sahne/dom/amblemYukle.ts');
    expect(kapanis).not.toContain('sahne/varlik/amblem/index.ts');
    expect(kapanis).not.toContain('sahne/dom/amblem.ts');
  });


  it('yükleyici amblem modülünü yalnız dinamik içe aktarımla ister', () => {
    const metin = readFileSync(resolve(KOK, 'sahne/dom/amblemYukle.ts'), 'utf8');
    expect(metin).toContain("import('./amblem.js')");
  });
});
