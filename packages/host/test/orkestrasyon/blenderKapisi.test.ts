// M13-2: Blender profilli koşu yalnız `blender_3d` profil probe'u "hazır" ise başlar; değilse
// `yetenek_hazir_degil` (sessizce MCP'siz sürmez). Profilsiz çalışan etkilenmez.
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { McpProfilDurumu } from '../../src/adapters/codex/mcpProfili.js';
import { profilOku } from '../../src/orkestrasyon/profil.js';
import { blenderKapisiKur } from '../../src/orkestrasyon/yetenekKapisi.js';
import { geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum } from './yardimci.js';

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

async function ortam(durum: (() => McpProfilDurumu) | null) {
  const veri = await ofisYaml(dizin, {
    calisanlar: [
      { id: 'uretici', oda: 'beyin', rol: '3B Üretici', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'acik', mcpProfili: 'blender' },
      { id: 'kodcu', oda: 'beyin', rol: 'Kod', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'acik' },
    ],
  });
  const claude = new SahteAdaptor('claude', tamam());
  const codex = new SahteAdaptor('codex', tamam());
  k = await kur(dizin, kayit(claude, codex), durum === null ? {} : { blenderKapisi: blenderKapisiKur(durum) }, veri);
  await k.servis.baslat();
}

it('Blender profili hazır değilse koşu başlamaz; hazır olunca probe kimliği profile yazılır', async () => {
  let d: McpProfilDurumu = 'baglanti_gerekli';
  await ortam(() => d);
  await expect(k!.servis.olustur({ calisanId: 'uretici', prompt: 'Modelle' }))
    .rejects.toMatchObject({ kod: 'yetenek_hazir_degil', message: expect.stringContaining('Blender') });
  d = 'yapilandirilmamis';
  await expect(k!.servis.olustur({ calisanId: 'uretici', prompt: 'Modelle' })).rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
  d = 'hazir';
  const g = await k!.servis.olustur({ calisanId: 'uretici', prompt: 'Modelle' });
  const p = await profilOku(k!.servis.kosularDizini, g.kosuId);
  expect(p?.yetenekProfili.yetenek).toMatchObject({ id: 'blender_3d', durum: 'hazir', izin: true, probeId: 'blender-profil' });
});

it('Blender profili olmayan çalışan kapıdan etkilenmez; kapı bağlı değilse profilli koşu başlamaz', async () => {
  await ortam(() => 'baglanti_gerekli');
  await expect(k!.servis.olustur({ calisanId: 'kodcu', prompt: 'Kodla' })).resolves.toMatchObject({ gorevId: expect.any(String) });
  await k!.servis.durdur();
  k!.yazici.kapat();
  k = undefined;
  await ortam(null);
  await expect(k!.servis.olustur({ calisanId: 'uretici', prompt: 'Modelle' })).rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
});
