// L1 uçtan uca (M3 kabul 12): gerçek `hostBaslat` + kalkan açık sahte Codex koşusu. Koşu git kancası
// dizinini ve koşu token'ını alır; `git push` kanca → `kanca.onayIste` → onay kartı olur, ret push'u durdurur
// ve kalkan push önerisi üretir. Uzak yalnız yerel bare depo; ağ ve gerçek sağlayıcı yok.
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { bareKur, commitAt, depoKur, git, kumKur, temelOrtam, type Kum } from '../git/yardimci.js';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, sahteleriKur } from './yardimci.js';

vi.setConfig({ testTimeout: 60_000 });

let kum: Kum;
const temizlik: (() => unknown)[] = [];

beforeEach(() => {
  kum = kumKur('okg-');
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kum.kok, { recursive: true, force: true });
});

function yaml(proje: string): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: codex-ana, saglayici: codex, home: varsayilan}
odalar:
  - {id: beyin, ad: Beyin}
projeler:
  kukla:
    kurum: meanval
    durum: aktif
    yol: ${proje}
    sorumlu: {saglayici: codex, model: gpt-6.1-terra, hesap: codex-ana}
kalkan: {varsayilan: acik}
telegram: {etkin: false}
`;
}

/** Codex JSONL taklidi: koşu içinde `git push` dener (kancanın onayını bekler), sonra turu bitirir. */
async function sahteCodex(dizin: string, iz: string): Promise<string> {
  const bin = join(dizin, 'sahte-codex');
  const satir = (o: unknown) => `printf '%s\\n' '${JSON.stringify(o)}'`;
  await writeFile(bin, [
    '#!/bin/sh',
    'cat > /dev/null',
    satir({ type: 'thread.started', thread_id: 'sahte-codex' }),
    satir({ type: 'turn.started' }),
    `env | grep -E '^(OFIS_RUN_ID|GIT_CONFIG_KEY_0|GIT_CONFIG_VALUE_0)=' > ${JSON.stringify(`${iz}.env`)}`,
    `GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=${JSON.stringify(kum.globalConfig)} git push origin main > ${JSON.stringify(iz)} 2>&1`,
    `echo "push=$?" >> ${JSON.stringify(iz)}`,
    satir({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'Bitti' } }),
    satir({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }),
    'exit 0',
  ].join('\n'));
  await chmod(bin, 0o700);
  return bin;
}

async function bekle<T>(fn: () => T | undefined, ms = 30_000): Promise<T> {
  const son = Date.now() + ms;
  for (;;) {
    const deger = fn();
    if (deger !== undefined) return deger;
    if (Date.now() > son) throw new Error('Bekleme zaman aşımı');
    await new Promise((coz) => setTimeout(coz, 50));
  }
}

describe('kalkan + git kapısı (gerçek host)', () => {
  it('kalkan açık sahte Codex koşusu kanca alır; git push kartı çıkar, ret push’u durdurur', async () => {
    const env = temelOrtam(kum);
    const proje = depoKur(kum, 'proje', env);
    commitAt(proje, 'a.txt', 'feat: ilk', env);
    const bare = bareKur(kum, 'uzak.git');
    git(proje, ['remote', 'add', 'origin', bare], env);
    const yamlDizin = await mkdtemp(join(kum.kok, 'y-'));
    const yamlYolu = join(yamlDizin, 'ofis.yaml');
    await writeFile(yamlYolu, yaml(proje));
    const iz = join(kum.kok, 'push.log');
    const bin = await sahteCodex(kum.kok, iz);
    const s = sahteleriKur();
    const sec = hostSecenekleri({ veri: join(kum.kok, 'veri'), yamlYolu }, s);
    const host = await hostAc({ ...sec, servis: { ...sec.servis, runtime: { binler: { codex: bin } } } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir).catch(() => undefined);

    const gorev = await cagir('gorev.olustur', { calisanId: 'kukla', prompt: 'Değişikliği gönder' });
    expect(gorev).toMatchObject({ ok: true });
    const kosuId = (gorev['result'] as { kosuId: string }).kosuId;

    const db = dbAc(host.yollar.ofisDb);
    temizlik.push(() => db.kapat());
    const onay = await bekle(() => db.get<{ id: string; action_type: string; status: string }>(
      "SELECT id, action_type, status FROM approval WHERE run_id = ? AND status = 'bekliyor'", kosuId));
    expect(onay.action_type).toBe('git.push');
    // Koşu ortamı: kanca dizini core.hooksPath, koşu kimliği.
    const ortam = await readFile(`${iz}.env`, 'utf8');
    expect(ortam).toContain(`OFIS_RUN_ID=${kosuId}`);
    expect(ortam).toContain(`GIT_CONFIG_VALUE_0=${join(host.yollar.gitKanca, kosuId)}`);
    const kart = db.get<{ payload: string }>("SELECT payload FROM event WHERE type = 'onay.bekliyor' ORDER BY id DESC LIMIT 1");
    expect(JSON.parse(kart?.payload ?? '{}')).toMatchObject({ runId: kosuId, onayId: onay.id, tur: 'git.push' });

    expect(await cagir('onay.coz', { onayId: onay.id, izin: false })).toMatchObject({ ok: true, result: { durum: 'ret' } });
    await bekle(() => {
      const r = db.get<{ status: string }>('SELECT status FROM run WHERE id = ?', kosuId);
      return r && !['kuyrukta', 'basliyor', 'calisiyor', 'onay_bekliyor'].includes(r.status) ? r : undefined;
    });
    expect(await readFile(iz, 'utf8')).toMatch(/push=[1-9]/);
    // Uzak dal hiç oluşmadı; kalkan reddi push önerisine çevirdi (Yürüt kullanıcıda).
    expect(git(bare, ['for-each-ref', 'refs/heads'], env).trim()).toBe('');
    await bekle(() => db.get("SELECT 1 AS v FROM event WHERE type = 'eylem.onerildi'"));
    expect(s.fetch).not.toHaveBeenCalled();
  });
});
