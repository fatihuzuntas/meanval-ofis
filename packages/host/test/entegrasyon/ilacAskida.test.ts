// İlaç askıda (ILAC_ACIK=false): YAML `kisisel.ilac.etkin: true` dese bile servisler bloğu görmez, RPC `ilac_kapali`
// döner (Cep Bugün/push da aynı görünümü okur). Dikiş (`ilacAcik: true`) eski yolu açar.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ILAC_ACIK, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ilacAcikMi, ilacGorunumu } from '../../src/kisisel/hatirlatma/anahtar.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

vi.setConfig({ testTimeout: 60_000 });

const YAML = `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
kisisel:
  ilac: {etkin: true, telegram: kapali}
  notlar: {etkin: true}
`;

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'oia-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('ilaç anahtarı', () => {
  it('varsayılan kapalı; dikiş açabilir', () => {
    expect(ILAC_ACIK).toBe(false);
    expect(ilacAcikMi({})).toBe(false);
    expect(ilacAcikMi({ ilacAcik: true })).toBe(true);
  });

  it('kapalı görünüm kisisel.ilac bloğunu düşürür, aynı ham nesne için aynı kopyayı verir', () => {
    const ham = { surum: 4, kisisel: { ilac: { etkin: true }, notlar: { etkin: true } } } as unknown as OfisYaml;
    const gor = ilacGorunumu(() => ham, false);
    const ilk = gor();
    expect(ilk?.kisisel?.ilac).toBeUndefined();
    expect(ilk?.kisisel?.notlar).toEqual({ etkin: true });
    expect(ham.kisisel?.ilac).toBeDefined();
    expect(gor()).toBe(ilk);
    const acik = (): OfisYaml | null => ham;
    expect(ilacGorunumu(acik, true)).toBe(acik);
  });

  it('YAML ilaç açık olsa da host ilac_kapali döner; dikişle açılır', async () => {
    const k = await kurulumHazirla(kok, () => YAML);
    const temel = hostSecenekleri(k, sahteleriKur());
    const anahtar = new BellekAnahtarSaglayici();
    const host = await hostAc({ ...temel, servis: { ...temel.servis, kasaAnahtari: anahtar } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    await vi.waitFor(() => expect(host.servisler.kasa.al()?.durum).toBe('acik'), { timeout: 15_000 });
    expect(await cagir('hatirlatma.liste', {})).toMatchObject({ ok: false, hata: { kod: 'ilac_kapali' } });
    await host.kapat();

    const acik = await hostAc({ ...temel, servis: { ...temel.servis, kasaAnahtari: anahtar, ilacAcik: true } }, temizlik);
    const cagir2 = await baglan(acik, temizlik);
    await vi.waitFor(() => expect(acik.servisler.kasa.al()?.durum).toBe('acik'), { timeout: 15_000 });
    expect(await cagir2('hatirlatma.liste', {})).toMatchObject({ ok: true, result: { planlar: [] } });
  });
});
