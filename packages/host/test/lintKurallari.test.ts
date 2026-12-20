// Lint kurallarının kendisi sınanır (v4 §27.0 ağ yasağı, §28.2 madde 3 kişisel import yasağı):
// bozuk örnekler gerçek kök eslint.config.js ile programatik olarak lint'lenir.
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const KOK = fileURLToPath(new URL('../../..', import.meta.url));
let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ cwd: KOK });
});

/** Sanal dosya yolunda kodu lint'ler; ihlal edilen kural adlarını döndürür. */
async function kurallar(dosya: string, kod: string): Promise<string[]> {
  const [sonuc] = await eslint.lintText(kod, { filePath: `${KOK}/${dosya}` });
  return (sonuc?.messages ?? []).map((m) => m.ruleId ?? `ayristirma:${m.message}`);
}

const ADAPTOR = 'packages/host/src/adapters/claude/bozuk.ts';

describe('kişisel import yasağı (v4 §28.2 madde 3)', () => {
  it.each([
    ['adapters → kisisel/kasa', ADAPTOR, "import { kasaAc } from '../../kisisel/kasa.js';\nexport const k = kasaAc;\n"],
    ['adapters → kisisel dizini', ADAPTOR, "export * from '../../kisisel';\n"],
    ['adapters → host barrel', ADAPTOR, "import { kasaAc } from '../../index.js';\nexport const k = kasaAc;\n"],
    ['saglayicilar → @ofis/host', 'packages/host/src/saglayicilar.ts', "export { kasaAc } from '@ofis/host';\n"],
    ['intake → kisisel (tip importu)', 'packages/host/src/intake/x.ts', "import type { Kasa } from '../kisisel/kasa.js';\nexport type K = Kasa;\n"],
    ['orkestrasyon', 'packages/host/src/orkestrasyon/a/b.ts', "import '../../kisisel/kapi.js';\n"],
    ['yetenek', 'packages/host/src/yetenek/x.ts', "export * from '../kisisel/kasa.js';\n"],
    ['artifacts', 'packages/host/src/artifacts/x.ts', "export * from '../kisisel/kasa.js';\n"],
    ['github', 'packages/host/src/github/x.ts', "export * from '../kisisel/kasa.js';\n"],
  ])('%s reddedilir', async (_ad, dosya, kod) => {
    expect(await kurallar(dosya, kod)).toContain('no-restricted-imports');
  });

  it('dinamik import ve require da reddedilir', async () => {
    const kod = [
      "export const a = () => import('../../kisisel/kasa.js');",
      'export const b = (ad: string) => import(`../../kisisel/${ad}.js`);',
      "declare const require: (ad: string) => unknown;\nexport const c = require('../../kisisel/kasa.js');",
    ].join('\n');
    const ihlaller = await kurallar(ADAPTOR, kod);
    // Şablonlu import ayrıca "hedefi sabit olmayan dinamik import" olarak da reddedilir (3+1).
    expect(ihlaller.filter((k) => k === 'no-restricted-syntax')).toHaveLength(4);
  });

  // Bulgu eslint.config.js:26 (3. tur) — src kökündeki saglayicilar.ts aynı dizin barrel'ını alamaz.
  it.each([
    "import { kasaAc } from './index.js';\nexport const k = kasaAc;\n",
    "export * from './index';\n",
    "export * from '.';\n",
    "export const a = () => import('./index.js');\n",
  ])('saglayicilar → aynı dizin barrel reddedilir (%#)', async (kod) => {
    const ihlaller = await kurallar('packages/host/src/saglayicilar.ts', kod);
    expect(ihlaller.some((k) => k === 'no-restricted-imports' || k === 'no-restricted-syntax')).toBe(true);
  });

  it('barrel dinamik import ile de alınamaz; saglayicilar kendi adaptör tablosunu alabilir', async () => {
    const kod = [
      "export const a = () => import('../../index.js');",
      "export const b = () => import('@ofis/host');",
    ].join('\n');
    expect((await kurallar(ADAPTOR, kod)).filter((k) => k === 'no-restricted-syntax')).toHaveLength(2);
    const serbest = "import { claudeGirdisi } from './adapters/claude/tablo.js';\nexport const g = claudeGirdisi;\n";
    expect(await kurallar('packages/host/src/saglayicilar.ts', serbest)).toEqual([]);
  });

  it('adaptörün kendi modülleri ve kisisel içi importlar serbest', async () => {
    expect(await kurallar(ADAPTOR, "import { x } from '../ortak/yardimci.js';\nexport const y = x;\n")).toEqual([]);
    expect(
      await kurallar('packages/host/src/kisisel/paylasim.ts', "import { kasaAc } from './kasa.js';\nexport const k = kasaAc;\n"),
    ).toEqual([]);
  });
});

describe('ham ağ yasağı (v4 §27.0)', () => {
  const HOST = 'packages/host/src/telegram/bozuk.ts';

  it.each([
    ['fetch', 'export const r = fetch("https://ornek.test");\n', 'no-restricted-globals'],
    ['globalThis.fetch', 'export const r = globalThis.fetch("https://ornek.test");\n', 'no-restricted-properties'],
    ['WebSocket', 'export const w = new WebSocket("wss://ornek.test");\n', 'no-restricted-globals'],
    ['node:http', "import { request } from 'node:http';\nexport const r = request;\n", 'no-restricted-imports'],
    ['https', "import https from 'https';\nexport const r = https;\n", 'no-restricted-imports'],
    ['node:http2', "import { connect } from 'node:http2';\nexport const r = connect;\n", 'no-restricted-imports'],
    ['undici', "import { request } from 'undici';\nexport const r = request;\n", 'no-restricted-imports'],
  ])('host içinde %s reddedilir', async (_ad, kod, kural) => {
    expect(await kurallar(HOST, kod)).toContain(kural);
  });

  // Bulgu eslint.config.js:69 (3. tur) — dinamik ağ modülü yüklemesi de reddedilir.
  it.each([
    ["import('node:https')", "export const r = () => import('node:https');\n"],
    ['import(`http`)', 'export const r = () => import(`http`);\n'],
    ["require('undici')", "declare const require: (a: string) => unknown;\nexport const r = require('undici');\n"],
    ['import(degisken)', "const ad = 'node:' + 'http';\nexport const r = () => import(ad);\n"],
    ['require(degisken)', "declare const require: (a: string) => unknown;\nconst ad = 'https';\nexport const r = require(ad);\n"],
  ])('host içinde dinamik %s reddedilir', async (_ad, kod) => {
    expect(await kurallar(HOST, kod)).toContain('no-restricted-syntax');
    expect(await kurallar(ADAPTOR, kod)).toContain('no-restricted-syntax');
  });

  it('host içinde sabit hedefli, ağ dışı dinamik import serbest', async () => {
    expect(await kurallar(HOST, "export const r = () => import('node:path');\n")).toEqual([]);
  });

  it('kişisel yasaklı katmanlarda da ağ yasağı geçerli (kural birleşimi)', async () => {
    expect(await kurallar(ADAPTOR, "import { request } from 'node:https';\nexport const r = request;\n")).toContain(
      'no-restricted-imports',
    );
    expect(await kurallar(ADAPTOR, 'export const r = fetch("https://ornek.test");\n')).toContain('no-restricted-globals');
  });

  it('yalnız ag/fetchSarmal.ts muaf; executeJavaScript yasağı host kuralı içinde de sürer', async () => {
    expect(await kurallar('packages/host/src/ag/fetchSarmal.ts', 'export const r = fetch("https://ornek.test");\n')).toEqual([]);
    const kod = 'declare const w: { executeJavaScript(k: string): void };\nw.executeJavaScript("1");\n';
    expect(await kurallar(HOST, kod)).toContain('no-restricted-properties');
  });

  it('keşif ağ kapısında yalnız node:https serbest; fetch ve diğer ham modüller yasak, başka dosyada https yasak', async () => {
    const KAPI = 'packages/host/src/ag/kesifKapisi.ts';
    expect(await kurallar(KAPI, "import { request } from 'node:https';\nexport const r = request;\n")).toEqual([]);
    expect(await kurallar(KAPI, 'export const r = fetch("https://ornek.test");\n')).toContain('no-restricted-globals');
    expect(await kurallar(KAPI, 'export const w = new WebSocket("wss://ornek.test");\n')).toContain('no-restricted-globals');
    expect(await kurallar(KAPI, "import { request } from 'node:http';\nexport const r = request;\n")).toContain('no-restricted-imports');
    expect(await kurallar(KAPI, "import { request } from 'undici';\nexport const r = request;\n")).toContain('no-restricted-imports');
    expect(await kurallar('packages/host/src/kesif/servis.ts', "import { request } from 'node:https';\nexport const r = request;\n"))
      .toContain('no-restricted-imports');
  });

  it('ham TCP/TLS/UDP yasak; whois kapısında yalnız node:net serbest, tekOrnek http ailesine kapalı', async () => {
    const WHOIS = 'packages/host/src/ag/whoisKapisi.ts';
    expect(await kurallar('packages/host/src/kesif/whois.ts', "import { connect } from 'node:net';\nexport const c = connect;\n"))
      .toContain('no-restricted-imports');
    expect(await kurallar(HOST, "import { createConnection } from 'net';\nexport const c = createConnection;\n")).toContain('no-restricted-imports');
    expect(await kurallar(HOST, "import { connect } from 'node:tls';\nexport const c = connect;\n")).toContain('no-restricted-imports');
    expect(await kurallar(HOST, "import dgram from 'node:dgram';\nexport const d = dgram;\n")).toContain('no-restricted-imports');
    expect(await kurallar(HOST, "import * as net from 'node:net';\nexport const s = new net.Socket();\n")).toContain('no-restricted-imports');
    expect(await kurallar(HOST, "import { Socket } from 'node:net';\nexport const s = new Socket();\n")).toContain('no-restricted-syntax');
    expect(await kurallar(HOST, "export const r = () => import('node:tls');\n")).toContain('no-restricted-syntax');
    expect(await kurallar(HOST, "import { isIP, createServer, type Socket } from 'node:net';\nexport const x = [isIP, createServer];\nexport type S = Socket;\n"))
      .toEqual([]);
    expect(await kurallar(WHOIS, "import { connect } from 'node:net';\nexport const c = connect;\n")).toEqual([]);
    expect(await kurallar(WHOIS, "import { request } from 'node:https';\nexport const r = request;\n")).toContain('no-restricted-imports');
    expect(await kurallar(WHOIS, "import { connect } from 'node:tls';\nexport const c = connect;\n")).toContain('no-restricted-imports');
    expect(await kurallar(WHOIS, 'export const r = fetch("https://ornek.test");\n')).toContain('no-restricted-globals');
    expect(await kurallar('packages/host/src/tekOrnek.ts', "import { connect } from 'node:net';\nexport const c = connect;\n")).toEqual([]);
    expect(await kurallar('packages/host/src/tekOrnek.ts', "import { request } from 'node:http';\nexport const r = request;\n"))
      .toContain('no-restricted-imports');
  });

  it('host dışı paket bu kurala tabi değil', async () => {
    expect(await kurallar('tools/sahte-cli/src/x.ts', 'export const r = fetch("https://ornek.test");\n')).toEqual([]);
  });
});
