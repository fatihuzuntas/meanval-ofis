import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { surecOrtami } from '../src/surec/ortam.js';

describe('süreç ortamı', () => {
  it('yalnız izinli temel ve açıkça verilen sır olmayan anahtarları geçirir', () => {
    const sonuc = surecOrtami({ PATH: '/bin', HOME: '/ev', LC_ALL: 'tr', TOKEN: 'x', OFIS_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', NODE_OPTIONS: 'x', DIGER: 'x' }, {
      ek: { CLAUDE_CONFIG_DIR: '/hesap', CODEX_HOME: '/codex', CUSTOM_KEY: 'gizli', HOST_TOKEN_YOLU: '/gizli', NORMAL: 'evet' },
    });
    expect(sonuc).toEqual({ PATH: '/bin', HOME: '/ev', LC_ALL: 'tr', CLAUDE_CONFIG_DIR: '/hesap', CODEX_HOME: '/codex', NORMAL: 'evet' });
  });
  it('kaynak ve ek içindeki sırları, tehlikeli yükleyicileri süzer', () => {
    const degerler = { TOKEN: 'x', DB_PASSWORD: 'x', PGPASSWORD: 'x', APIKEY: 'x', SSH_AUTH_SOCK: '/sock', XDG_CONFIG_HOME: '/x', DYLD_INSERT_LIBRARIES: 'x', LD_PRELOAD: 'x' };
    expect(surecOrtami(degerler, { ek: degerler })).toEqual({ SSH_AUTH_SOCK: '/sock', XDG_CONFIG_HOME: '/x' });
  });
  it('gerçek çocuk süreçte ortam kanaryasını denetler', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'ortam-kanarya-'));
    try {
      const senaryo = join(dizin, 'senaryo');
      const dosya = join(dizin, 'sonuc');
      await writeFile(senaryo, JSON.stringify({ t: 'cikis', kod: 0 }));
      for (const izinli of [false, true]) {
        const kanarya = 'sentetik-kanarya-843';
        const ortam = surecOrtami({ PATH: process.env.PATH, DB_PASSWORD: kanarya }, {
          ek: { SAHTE_SENARYO: senaryo, SAHTE_KANARYA: kanarya, SAHTE_KANARYA_DOSYASI: dosya, DB_PASSWORD: kanarya },
          projeSirlari: izinli ? { DB_PASSWORD: kanarya } : {},
        });
        const bin = fileURLToPath(new URL('../../../tools/sahte-cli/bin/sahte.mjs', import.meta.url));
        const cocuk = spawn(process.execPath, [bin, 'codex'], { env: ortam });
        const kod = await new Promise<number | null>((tamamla, reddet) => { cocuk.once('error', reddet); cocuk.once('close', tamamla); });
        expect(kod).toBe(0);
        const metin = await readFile(dosya, 'utf8');
        expect(JSON.parse(metin)).toEqual({ argv: false, stdin: false, env: izinli });
        expect(metin).not.toContain(kanarya);
      }
    } finally { await rm(dizin, { recursive: true, force: true }); }
  });
  it('yalnız açık verilen sırlara izin verir, yasaklı iki anahtarı her zaman siler', () => {
    const sonuc = surecOrtami({ OPENAI_API_KEY: 'kaynak', PATH: '/bin' }, {
      projeSirlari: { DB_PASSWORD: 'db', OFIS_TOKEN: 'x' },
      ek: { OPENAI_API_KEY: 'secili', TELEGRAM_TOKEN: 't', NODE_OPTIONS: 'x', ELECTRON_RUN_AS_NODE: '1' },
    });
    expect(sonuc).toEqual({ PATH: '/bin', DB_PASSWORD: 'db' });
  });
  it('uygulama ve faturalama sırlarını tüm yollarda süzer, kancayı yalnız özel seçenekten geçirir', () => {
    const sirlar = { OPENAI_API_KEY: 'api', COOLIFY_TOKEN_RO: 'coolify', TELEGRAM_TOKEN: 'tel', OFIS_RUN_ID: 'sahte' };
    expect(surecOrtami(sirlar, { ek: sirlar, projeSirlari: sirlar,
      kanca: { OFIS_RUN_ID: 'run', OFIS_SOCK: '/sock', OFIS_KANCA_TOKEN: 'kanca' } }))
      .toEqual({ OFIS_RUN_ID: 'run', OFIS_SOCK: '/sock', OFIS_KANCA_TOKEN: 'kanca' });
  });
  it('git kapısı değişkenleri kanca üzerinden gelir; ek kanalından gelen GIT_CONFIG_KEY_0 düşer', () => {
    const kanca = { OFIS_RUN_ID: 'run', OFIS_SOCK: '/sock', OFIS_KANCA_TOKEN: 'k', gitKancaDizini: '/as/git-kanca' };
    const sahte = { GIT_CONFIG_COUNT: '9', GIT_CONFIG_KEY_0: 'core.pager', GIT_CONFIG_VALUE_0: 'sahte' };
    const sonuc = surecOrtami({ PATH: '/bin' }, { ek: sahte, kanca });
    expect(sonuc).toMatchObject({
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/as/git-kanca',
    });
    // Kanca yokken hiçbir kanaldan kısmi GIT_CONFIG_* kümesi oluşmaz.
    expect(surecOrtami({ PATH: '/bin' }, { ek: sahte, projeSirlari: sahte })).toEqual({ PATH: '/bin' });
  });
});
