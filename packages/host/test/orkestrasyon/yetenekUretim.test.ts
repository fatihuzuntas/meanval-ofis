// D7 servis.ts:95 / yetenekKapisi.ts:30 (kritik): üretimde `yetenek.yokla`nın yazdığı sıfır token kaydı
// (`mcp:`/`oz:`, hesap `varsayilan`, model null) yetenekli görevi ve GM yetenek rotasını açar; kayıt
// koşu profiline (hesap, kalkan) bağlanır, MCP yapılandırması değişince eski kayıt yetmez.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { MCPKaydi } from '../../src/ortamlar/mcp-envanter/index.js';
import { profilOku } from '../../src/orkestrasyon/profil.js';
import { routerKur } from '../../src/orkestrasyon/router.js';
import { yetenekKapisiKur } from '../../src/orkestrasyon/yetenekKapisi.js';
import { YetenekServisi } from '../../src/yetenek/servis.js';
import { sahteKayit } from '../yetenek/yardimci.js';
import { bekle, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, testDb, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const tamam = () => () => ({ oturumId: 'o', olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor: 'Bitti.' }] });

async function ortam(mcp: MCPKaydi[], ek: Partial<Record<string, unknown>> = {}) {
  const taban = await ofisYaml(dizin);
  const veri = await ofisYaml(dizin, {
    hesaplar: [...taban.hesaplar ?? [], { id: 'claude-ek', saglayici: 'claude', home: join(dizin, 'ek') }],
    calisanlar: [
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali' },
      { id: 'gorselci', oda: 'beyin', rol: 'Görselci', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'kapali' },
      { id: 'kalkanli', oda: 'beyin', rol: 'Deploy', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'acik' },
    ],
    ...ek,
  });
  const envanter = { kayitlar: mcp };
  const claude = new SahteAdaptor('claude', tamam());
  const codex = new SahteAdaptor('codex', tamam());
  const db = testDb();
  const yetenek = new YetenekServisi({
    db,
    envanter: async (istek) => ({
      zaman: 1, kayitlar: envanter.kayitlar.filter((x) => istek.kaynaklar.includes(x.saglayici)),
      saglayiciCliBaslatildi: 0, hatalar: [],
    } as never),
    ozellikYoklayici: async (s) => (s === 'codex' ? { surum: '1.0.0', ozellikler: ['image_gen'] } : null),
  });
  k = await kur(dizin, kayit(claude, codex), { yetenekOnKosulu: yetenekKapisiKur(yetenek, db) }, veri, db);
  await k.servis.baslat();
  return { yetenek, envanter, claude, codex };
}

it('yetenek.yokla kaydı Codex resim ve Claude Figma görevini başlatır; probe kimliği profile yazılır', async () => {
  const o = await ortam([sahteKayit('claude', 'figma'), sahteKayit('codex', 'coolify')]);
  await expect(k!.servis.olustur({ calisanId: 'gorselci', prompt: 'Çiz', yetenek: 'resim_uret' }))
    .rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
  await o.yetenek.yokla();
  const resim = await k!.servis.olustur({ calisanId: 'gorselci', prompt: 'Çiz', yetenek: 'resim_uret' });
  const figma = await k!.servis.olustur({ calisanId: 'yazar', prompt: 'Tasarla', yetenek: 'figma_tasarim' });
  for (const g of [resim, figma]) {
    const p = await profilOku(k!.servis.kosularDizini, g.kosuId);
    expect(p?.yetenekProfili.yetenek).toMatchObject({ durum: 'hazir', izin: true, probeId: expect.any(String) });
  }
  // Kalkanlı Codex `--ignore-user-config` ile kullanıcı MCP'sini yüklemez: varsayılan kayıt yetmez.
  await expect(k!.servis.olustur({ calisanId: 'kalkanli', prompt: 'Deploy', yetenek: 'coolify_deploy' }))
    .rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
  // Varsayılan dizin kaydı ayrı dizinli ek hesaba geçmez.
  k!.veri.calisanlar![0]!.hesap = 'claude-ek';
  await expect(k!.servis.olustur({ calisanId: 'yazar', prompt: 'Tasarla', yetenek: 'figma_tasarim' }))
    .rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
});

it('MCP yapılandırması değişince eski yoklama kaydı görevi açmaz', async () => {
  const o = await ortam([sahteKayit('claude', 'figma')]);
  await o.yetenek.yokla();
  o.envanter.kayitlar = [sahteKayit('claude', 'figma'), sahteKayit('claude', 'baska')];
  await expect(k!.servis.olustur({ calisanId: 'yazar', prompt: 'Tasarla', yetenek: 'figma_tasarim' }))
    .rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
});

it('yetenek.yokla → gm.planla (açık yetenek) uçtan uca koşuyu başlatır', async () => {
  const o = await ortam([]);
  await o.yetenek.yokla({ saglayicilar: ['codex'] });
  const v = k!.veri;
  const y = k!.yazici;
  const { router } = routerKur({
    servis: k!.servis, db: k!.db, olayYaz: (e) => y.yaz(e), etkin: () => v, adaptorler: kayit(o.claude, o.codex),
    yetenekListe: () => o.yetenek.liste(), calismaDizini: join(dizin, 'gm-bos'),
  });
  const s = await router.planla({ prompt: 'Logo çiz', yetenek: 'resim_uret' });
  expect(s).toMatchObject({ tur: 'gorev', kaynak: 'yetenek', routerCagrisi: 0 });
  if (s.tur !== 'gorev') throw new Error('görev bekleniyordu');
  await bekle(() => k!.db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', s.gorevId)?.status === 'bitti');
  expect(o.codex.tanimlar.map((t) => t.calisanId)).toEqual(['gorselci']);
});
