import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { EylemListeSonucuSemasi, GorevOlusturSonucuSemasi, OnayListeSonucuSemasi, PROTOKOL_SURUMU } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { dbAc } from '../../src/db.js';
import { ISTEMCI_DOSYASI, shTirnak } from '../../src/git/kancaBetikleri.js';
import { tokenOku } from '../../src/ipc/token.js';
import { yollariBelirle } from '../../src/yollar.js';
import { ilkKurulumuOnayla } from '../entegrasyon/yardimci.js';
import { bareKur, betikYaz, depoKur, git, kumKur, temelOrtam, type Kum } from '../git/yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

vi.setConfig({ testTimeout: 90_000 });

const komutCalistir = promisify(execFile);
const tsKanca = fileURLToPath(new URL('../yardimci/ts-kanca.mjs', import.meta.url));
const anaModul = new URL('../../src/main.ts', import.meta.url).href;
const ayarModulu = new URL('../../src/config/yukleyici.ts', import.meta.url).href;
const REF = 'refs/heads/main';
// Alt host + sahte CLI + git kancası zinciri paralel yükte (yük ort. ~70) ~10 sn sürebiliyor: koşul yoklanır, üst sınır geniş.
const BEKLEME = { timeout: 30_000, interval: 25 };
let kum: Kum;
const temizlik: (() => unknown)[] = [];

beforeEach(() => { kum = kumKur('ofis-sir14-'); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kum.kok, { recursive: true, force: true });
});

function yaml(proje: string): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  selvi: {ad: Selvi}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: codex-ana, saglayici: codex, home: varsayilan}
odalar:
  - {id: beyin, ad: Beyin}
projeler:
  selvi:
    kurum: selvi
    durum: aktif
    yol: ${JSON.stringify(proje)}
    sorumlu: {saglayici: codex, model: gpt-6.1-terra, hesap: codex-ana}
kalkan: {varsayilan: acik}
telegram: {etkin: false}
`;
}

async function hazirla() {
  const env = temelOrtam(kum, { HOME: kum.kok });
  const proje = depoKur(kum, 'Selvi', env);
  const uzak = bareKur(kum, 'uzak.git');
  git(proje, ['remote', 'add', 'origin', uzak], env);
  git(uzak, ['config', 'core.logAllRefUpdates', 'true'], env);
  const agac = git(proje, ['write-tree'], env).trim();
  const kok = git(proje, ['commit-tree', agac, '-m', 'Başlangıç'], env).trim();
  git(proje, ['update-ref', REF, kok], env);
  const yamlDizin = join(kum.kok, 'yaml');
  await mkdir(yamlDizin);
  const yamlYolu = join(yamlDizin, 'ofis.yaml');
  await writeFile(yamlYolu, yaml(proje));
  return { proje, uzak, kok, agac, yamlYolu, env, bin: join(kum.kok, 'sahte-codex'), veri: join(kum.kok, 'veri') };
}

type Kurulum = Awaited<ReturnType<typeof hazirla>>;

function yeniHead(k: Kurulum, ebeveyn: string, mesaj: string): string {
  const sha = git(k.proje, ['commit-tree', k.agac, '-p', ebeveyn, '-m', mesaj], k.env).trim();
  git(k.proje, ['update-ref', REF, sha], k.env);
  return sha;
}

function sahteCodex(k: Kurulum, atifli = false): void {
  const satir = (o: unknown) => `printf '%s\n' ${shTirnak(JSON.stringify(o))}`;
  const rapor = '```ofis-oneri\n{"tur":"git.push","hedef":"origin main","neden":"Gönderim bekliyor"}\n```';
  betikYaz(k.bin, [
    'set -e', 'cat > /dev/null',
    satir({ type: 'thread.started', thread_id: 'sahte-codex' }),
    satir({ type: 'turn.started' }),
    `export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=${shTirnak(kum.globalConfig)}`,
    ...(atifli ? [
      `sha=$(git commit-tree ${k.agac} -p HEAD -m 'Sahte değişiklik' -m 'Co-Authored-By: Claude')`,
      `git update-ref ${REF} "$sha"`,
    ] : []),
    'umask 077',
    `printf '%s' "$OFIS_KANCA_TOKEN" > ${shTirnak(join(kum.kok, 'kanca-token'))}`,
    `git push origin main > ${shTirnak(join(kum.kok, 'push.log'))} 2>&1 || true`,
    satir({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: rapor } }),
    satir({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }),
  ].join('\n'));
}

async function altHostAc(k: Kurulum) {
  const sec = { veri: k.veri, ortam: { OFIS_YAML: k.yamlYolu } };
  const yollar = yollariBelirle(sec);
  const kaynak = `
    import { hostBaslat } from ${JSON.stringify(anaModul)};
    import { ConfigYukleyici } from ${JSON.stringify(ayarModulu)};
    const host = await hostBaslat({
      ...${JSON.stringify(sec)},
      yapilandirma: async (yollar, yazici) => {
        const ayar = new ConfigYukleyici(yollar.ofisYaml, {
          veriDizini: yollar.veri, yazici, onayAnahtariAl: () => new Uint8Array(32).fill(7),
        });
        await ayar.yukle();
        return ayar;
      },
      servis: {
        runtime: { binler: { codex: ${JSON.stringify(k.bin)} } },
        fetchFn: async () => { throw new Error('HTTP çağrılmamalı'); },
        cozumleFn: async () => [], sirOku: () => null,
        ghCalistirici: async () => { throw new Error('gh çağrılmamalı'); },
      },
    });
    process.once('SIGTERM', () => { void host.kapat().finally(() => process.exit(0)); });
    process.send('hazir');
  `;
  const alt = spawn(process.execPath, [
    '--disable-warning=ExperimentalWarning', '--experimental-transform-types', '--conditions=@ofis/kaynak',
    '--import', tsKanca, '--input-type=module', '--eval', kaynak,
  ], { env: k.env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let stderr = '';
  alt.stderr?.on('data', (parca: Buffer) => { stderr += parca.toString(); });
  const cikis = once(alt, 'close');
  const kapat = async (sinyal: NodeJS.Signals = 'SIGTERM') => {
    alt.kill(sinyal);
    return cikis;
  };
  temizlik.push(() => kapat());
  await Promise.race([
    once(alt, 'message').then(([mesaj]) => { expect(mesaj).toBe('hazir'); }),
    cikis.then(() => { throw new Error(`Host alt süreci durdu:\n${stderr}`); }),
  ]);
  const istemci = await Istemci.ac(yollar.hostSock);
  temizlik.push(() => istemci.soket.destroy());
  istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token: await tokenOku(yollar.veri), rol: 'ui' });
  expect((await istemci.bekle(1))[0]).toMatchObject({ ok: true });
  let sayac = 0;
  const cagir = async (method: string, params: unknown = {}) => {
    const id = `sir14-${++sayac}`;
    istemci.gonder({ v: PROTOKOL_SURUMU, id, method, params });
    return (await istemci.bul(idIle(id))) as Record<string, unknown>;
  };
  return { cagir, kapat, yollar };
}

type Cagir = Awaited<ReturnType<typeof altHostAc>>['cagir'];

async function kosuBaslat(cagir: Cagir): Promise<string> {
  const { kosuId } = GorevOlusturSonucuSemasi.parse((await cagir('gorev.olustur', {
    calisanId: 'selvi', prompt: 'Kukla depoyu gönder',
  }))['result']);
  return kosuId;
}

async function pushKarti(cagir: Cagir, runId: string) {
  const sonuc = EylemListeSonucuSemasi.parse((await cagir('eylem.liste'))['result']);
  return sonuc.eylemler.find(e => e.runId === runId && e.kart.oneri.tur === 'git.push');
}

async function pushOnayi(cagir: Cagir, runId: string) {
  const sonuc = OnayListeSonucuSemasi.parse((await cagir('onay.liste'))['result']);
  return sonuc.onaylar.find(o => o.runId === runId && o.tur === 'git.push');
}

it('SIR-14 Claude atfı pushu durdurur, HEAD değişince yeni kart yalnız bir kez yürütülür', async () => {
  const k = await hazirla();
  sahteCodex(k, true);
  const { cagir, yollar } = await altHostAc(k);
  await ilkKurulumuOnayla(cagir);

  const atifliKosu = await kosuBaslat(cagir);
  const { atifli, hamListe } = await vi.waitFor(async () => {
    const hamListe = (await cagir('eylem.liste'))['result'];
    const liste = z.object({ eylemler: z.array(z.object({
      eylemId: z.string(), runId: z.string(), kart: z.object({ oneri: z.object({ tur: z.string() }), push: z.unknown().optional() }),
    })) }).parse(hamListe);
    const atifli = liste.eylemler.find(e => e.runId === atifliKosu && e.kart.oneri.tur === 'git.push');
    if (!atifli) throw new Error('Atıflı push kartı açılmadı');
    return { atifli, hamListe };
  }, BEKLEME);
  expect(atifli.kart.push).toMatchObject({ izin: false, atifli: [{ bulgular: [{ kural: 'trailer-ai' }] }] });
  const dogruListe = EylemListeSonucuSemasi.safeParse(hamListe);
  // Kart şeması bozulsa bile push reddi ve sonraki onay sınanır.
  expect.soft(dogruListe.error?.issues ?? [], 'Atıflı kart eylem.liste sözleşmesinden geçmeli').toEqual([]);
  expect(await readFile(join(kum.kok, 'push.log'), 'utf8')).toContain('AI atıflı commit push edilemez');
  expect(await cagir('eylem.yurut', { eylemId: atifli.eylemId })).toMatchObject({ ok: true, result: { durum: 'hata' } });
  expect(git(k.uzak, ['for-each-ref', REF], k.env)).toBe('');

  yeniHead(k, k.kok, 'Temiz değişiklik');
  sahteCodex(k);
  const temizKosu = await kosuBaslat(cagir);
  const onay = await vi.waitFor(async () => {
    const kart = await pushOnayi(cagir, temizKosu);
    if (!kart) throw new Error('Kanca onayı açılmadı');
    return kart;
  }, BEKLEME);
  expect(await cagir('onay.coz', { onayId: onay.onayId, izin: false })).toMatchObject({ ok: true, result: { durum: 'ret' } });
  const temiz = await vi.waitFor(async () => {
    const kart = await pushKarti(cagir, temizKosu);
    if (!kart) throw new Error('Temiz push kartı açılmadı');
    return kart;
  }, BEKLEME);
  expect(temiz.kart.push).toMatchObject({ izin: true, atifli: [] });
  const sha = yeniHead(k, 'HEAD', 'Onay kartından sonraki değişiklik');
  expect(await cagir('eylem.yurut', { eylemId: temiz.eylemId })).toMatchObject({
    ok: true, result: { durum: 'hata', cikti: expect.stringContaining('Yeni onay gerekli') },
  });
  expect(git(k.uzak, ['for-each-ref', REF], k.env)).toBe('');
  const yeni = await pushKarti(cagir, temizKosu);
  expect(yeni?.eylemId).toBeDefined();
  expect(yeni?.eylemId).not.toBe(temiz.eylemId);
  expect(yeni?.kart.push).toMatchObject({ izin: true, atifli: [] });
  const db = dbAc(yollar.ofisDb);
  try {
    expect(db.get('SELECT type FROM event WHERE type = ? AND json_extract(payload, ?) = ?',
      'eylem.onerildi', '$.eylemId', yeni?.eylemId ?? '')).toBeDefined();
  } finally {
    db.kapat();
  }
  const karar = { eylemId: yeni?.eylemId };
  expect(await cagir('eylem.yurut', karar)).toMatchObject({ ok: true, result: { durum: 'yurutuldu' } });
  expect(await cagir('eylem.yurut', karar)).toMatchObject({ ok: false, hata: { kod: 'eylem_kapali' } });
  expect(git(k.uzak, ['reflog', 'show', '--format=%H', REF], k.env).trim()).toBe(sha);
});

it('SIR-14 SIGKILL sonrası eski kanca tokenı reddedilir, koşu ve onay kurtarılır', async () => {
  const k = await hazirla();
  sahteCodex(k);
  const ilk = await altHostAc(k);
  await ilkKurulumuOnayla(ilk.cagir);
  const runId = await kosuBaslat(ilk.cagir);
  const onay = await vi.waitFor(async () => {
    const kart = await pushOnayi(ilk.cagir, runId);
    if (!kart) throw new Error('Çökme öncesi kanca onayı açılmadı');
    return kart;
  }, BEKLEME);
  const token = await readFile(join(kum.kok, 'kanca-token'), 'utf8');
  expect(token.length).toBe(64);
  const tekrarDizini = join(kum.kok, 'tekrar-kanca');
  await mkdir(tekrarDizini);
  // Host ölü süreçlerin kanca dizinini temizleyebilir. Tekrar testinde aynı istemciyi koru.
  const tekrarIstemci = join(tekrarDizini, ISTEMCI_DOSYASI);
  await cp(join(ilk.yollar.gitKanca, runId, ISTEMCI_DOSYASI), tekrarIstemci);
  betikYaz(join(tekrarDizini, 'pre-push'), `exec ${shTirnak(process.execPath)} ${shTirnak(tekrarIstemci)} "$@"`);
  await expect(ilk.kapat('SIGKILL')).resolves.toEqual([null, 'SIGKILL']);

  const yeni = await altHostAc(k);
  expect(await yeni.cagir('onay.coz', { onayId: onay.onayId, izin: true })).toMatchObject({ ok: false, hata: { kod: 'onay_kapali' } });
  const db = dbAc(yeni.yollar.ofisDb);
  try {
    expect(db.get('SELECT status FROM run WHERE id = ?', runId)).toEqual({ status: 'interrupted' });
    expect(db.get('SELECT status FROM approval WHERE id = ?', onay.onayId)).toEqual({ status: 'expired' });
  } finally {
    db.kapat();
  }
  const kanca = await Istemci.ac(yeni.yollar.hostSock);
  temizlik.push(() => kanca.soket.destroy());
  kanca.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol: 'kanca' });
  expect(await kanca.bekle(1)).toEqual([]);
  expect(kanca.kapali).toBe(true);

  await expect(komutCalistir('git', ['-C', k.proje, '-c', `core.hooksPath=${tekrarDizini}`, 'push', 'origin', 'main'], {
    timeout: 5000,
    env: { ...k.env, OFIS_RUN_ID: runId, OFIS_SOCK: yeni.yollar.hostSock, OFIS_KANCA_TOKEN: token },
  })).rejects.toMatchObject({ stderr: expect.stringContaining('push onay gerektirir ve onaylanmadı') });
  expect(git(k.uzak, ['for-each-ref', REF], k.env)).toBe('');
});
