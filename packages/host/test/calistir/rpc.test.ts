// IPC üzerinden ÇALIŞTIR metotları: şema doğrulama, hata kodları, kayıt modunda fail-closed.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalistirProfillerSonucuSemasi, PROTOKOL_SURUMU, SONUC_SOZLESMELERI } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { calistirMetotlariKaydet } from '../../src/calistir/rpc.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { DEPOLAR, dbKur, proje, servisKur } from './yardimci.js';

const TOKEN = 'cd'.repeat(32);
let dizin: string;
let db: Db;
let sunucu: IpcSunucusu;
let mod: KayitModu;
const istemciler: Istemci[] = [];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'crpc-'));
  db = dbKur();
  mod = new KayitModu(); // sözlük yok: kayıt modunda adlı çıkış fail-closed
  sunucu = new IpcSunucusu({ soketYolu: join(dizin, 's', 'host.sock'), token: TOKEN, hostVersion: '1.0.0', kayitModu: mod });
  const { servis } = servisKur(db, dizin, { docker: proje(join(DEPOLAR, 'docker'), 4100) });
  calistirMetotlariKaydet(sunucu, servis);
  await sunucu.dinle();
});
afterEach(async () => {
  for (const i of istemciler.splice(0)) i.soket.destroy();
  await sunucu.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

let sayac = 0;
async function cagir(method: string, params: unknown): Promise<{ ok: boolean; result?: unknown; hata?: { kod: string } }> {
  const i = await Istemci.ac(join(dizin, 's', 'host.sock'));
  istemciler.push(i);
  i.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
  await i.bekle(1);
  const id = `c${++sayac}`;
  i.gonder({ v: PROTOKOL_SURUMU, id, method, params });
  return (await i.bul(idIle(id))) as { ok: boolean; result?: unknown; hata?: { kod: string } };
}

describe('calistir.* RPC', () => {
  it('sözleşmeler contracts ta tanımlı ve ad içerebilir sayılır', () => {
    for (const m of ['calistir.profiller', 'calistir.baslat', 'calistir.durdur', 'calistir.yenidenBaslat', 'calistir.log', 'repo.klonlaCalistir'] as const) {
      expect(SONUC_SOZLESMELERI[m]?.adIcermez).toBe(false);
    }
  });

  it('profiller şemaya uyar ve önbelleğe yazılır', async () => {
    const y = await cagir('calistir.profiller', { projeId: 'docker' });
    expect(y.ok).toBe(true);
    const s = CalistirProfillerSonucuSemasi.parse(y.result);
    expect(s.profiller.map(p => p.id)).toEqual(['docker']);
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM env_snapshot WHERE kind = 'calistir' AND target = 'docker'")?.n).toBe(1);
  });

  it('geçersiz parametre, bilinmeyen proje/süreç sabit kodlu hata döner', async () => {
    expect((await cagir('calistir.baslat', { projeId: '../x', profilId: 'dev' })).hata?.kod).toBe('gecersiz_istek');
    expect((await cagir('calistir.baslat', { projeId: 'yok', profilId: 'dev' })).hata?.kod).toBe('calistir_bulunamadi');
    expect((await cagir('calistir.log', { procId: '33333333-3333-4333-8333-333333333333' })).hata?.kod).toBe('calistir_bulunamadi');
    expect((await cagir('calistir.durdur', { procId: 'x' })).hata?.kod).toBe('gecersiz_istek');
    expect((await cagir('repo.klonlaCalistir', { projeId: 'p', repo: '-x/y' })).hata?.kod).toBe('gecersiz_istek');
    expect((await cagir('repo.klonlaCalistir', { projeId: 'p', repo: 'a/b' })).result).toMatchObject({ durum: 'klon_hatasi', yerelYol: null });
  });

  it('kayıt modunda sözlük yoksa ad taşıyabilen sonuç çıkmaz (fail-closed)', async () => {
    mod.ayarla(true);
    const y = await cagir('calistir.profiller', { projeId: 'docker' });
    expect(y.ok).toBe(false);
    expect(JSON.stringify(y)).not.toContain('compose.dev.yml');
  });
});
