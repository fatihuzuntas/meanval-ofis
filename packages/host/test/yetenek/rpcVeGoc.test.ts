import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  KABUL_MCP_KIMLIKLERI, PROTOKOL_SURUMU, type Yanit, type YetenekListeSonucu, type YetenekYoklaSonucu,
} from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { tokenOlustur } from '../../src/ipc/token.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { YetenekServisi } from '../../src/yetenek/index.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { sahteEnvanter, sahteKayit, TEST_MIGRATIONLARI, testDb } from './yardimci.js';

let dizin: string;
let db: Db;
beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-yetenek-'));
  db = testDb();
});
afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

async function rpc(i: Istemci, id: string, method: string, params: unknown): Promise<Yanit> {
  i.gonder({ v: PROTOKOL_SURUMU, id, method, params });
  return (await i.bul(idIle(id))) as Yanit;
}

describe('migration 006', () => {
  it('001-005 sonrasına uygulanır; tablolar ve kısıtlar var; idempotent', () => {
    const d = dbAc(':memory:');
    const ilk = migrationUygula(d, TEST_MIGRATIONLARI);
    expect(ilk.simdiki).toBe(6);
    expect(ilk.uygulanan.at(-1)).toBe('006_m3_yetenek');
    expect(migrationUygula(d, TEST_MIGRATIONLARI).uygulanan).toEqual([]);
    const tablolar = d.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name);
    expect(tablolar).toEqual(expect.arrayContaining(['capability_probe', 'artifact']));
    expect(() =>
      d.run(`INSERT INTO capability_probe(id, capability_id, provider, account_ref, transport, profile_hash, status,
        evidence_level, observed_at, result_json) VALUES ('x','c','gpt','a','cli','h','available','denendi',1,'{}')`),
    ).toThrow(/CHECK/);
    expect(() =>
      d.run(`INSERT INTO capability_probe(id, capability_id, provider, account_ref, transport, profile_hash, status,
        evidence_level, observed_at, result_json) VALUES ('x','c','codex','a','cli','h','hazir','denendi',1,'{}')`),
    ).toThrow(/CHECK/);
    d.kapat();
  });
});

describe('RPC yetenek.liste / yetenek.yokla', () => {
  it('IPC: liste 17 satır + 5 kabul MCP; yokla sıfır token; kayıt modunda da çalışır; renderer yol gönderemez', async () => {
    const yazici = new OlayYazici(db, { araMs: 5 });
    const env = sahteEnvanter([sahteKayit('claude', 'figma')]);
    const servis = new YetenekServisi({ db, envanter: env.fn, yayinci: yazici });
    const kayitModu = new KayitModu({ takmaAdlar: () => ({ ara: () => null }) as never });
    const soketYolu = join(dizin, 'h.sock');
    const token = tokenOlustur();
    const sunucu = new IpcSunucusu({ soketYolu, token, hostVersion: '0.0.0', kayitModu });
    cekirdekMetotlariKaydet({ sunucu, yayinci: yazici, hostVersion: '0.0.0', yetenekServisi: servis });
    await sunucu.dinle();
    const i = await Istemci.ac(soketYolu);
    try {
      i.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol: 'ui' });
      await i.bekle(1);

      const bos = await rpc(i, 'a', 'yetenek.liste', {});
      expect(bos.ok).toBe(true);
      const l0 = (bos as { result: YetenekListeSonucu }).result;
      expect(l0.satirlar).toHaveLength(17);
      expect(l0.satirlar.some((x) => x.durum === 'hazir')).toBe(false);

      const y = await rpc(i, 'b', 'yetenek.yokla', {});
      expect(y.ok).toBe(true);
      expect((y as { result: YetenekYoklaSonucu }).result.promptGonderilmedi).toBe(true);

      const l1 = ((await rpc(i, 'c', 'yetenek.liste', { durum: 'hazir' })) as { result: YetenekListeSonucu }).result;
      expect(l1.mcp.map((m) => m.id)).toEqual(['figma']);
      for (const id of KABUL_MCP_KIMLIKLERI) {
        const hepsi = ((await rpc(i, `d${id}`, 'yetenek.liste', {})) as { result: YetenekListeSonucu }).result;
        expect(hepsi.mcp.find((m) => m.id === id)).toBeDefined();
      }

      // Renderer yol/sunucu adı/kaynak listeleme gönderemez.
      for (const [n, p] of [['e1', { projeDizinleri: ['/etc'] }], ['e2', { kaynakListele: true }], ['e3', { saglayicilar: ['gpt'] }]] as const) {
        const r = await rpc(i, n, 'yetenek.yokla', p);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.hata.kod).toBe('gecersiz_istek');
      }
    } finally {
      i.soket.destroy();
      await sunucu.kapat();
      yazici.kapat();
    }
  });
});
