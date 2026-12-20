// Bulgu 3: mod kapalıyken hazırlanan yanıt, sokete yazılmadan önce kayıt modu açılırsa içerik taşımamalı.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModuSonucuSemasi, PROTOKOL_SURUMU, type OfisYaml } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { calisanListeMetoduKaydet } from '../../src/ipc/calisanListe.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { tm } from '../yardimci/testMetotlari.js';

// Modu çeviren yer tutucu `test.modAyarla` (kayıt modu RPC'si kaldırıldı).
vi.mock('@ofis/contracts', async (asil) =>
  (await import('../yardimci/testMetotlari.js')).contractsGenislet(await asil()));

const TOKEN = 'cd'.repeat(32);

const YAML: OfisYaml = {
  surum: 4,
  ofis: { ad: 'Meanval Ofis', takmaAd: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval', takmaAd: 'Kurum 1' }, kisisel: { ad: 'Kişisel' } },
  odalar: [{ id: 'oda-1', ad: 'Ana Oda', kurum: 'meanval' }, { id: 'ev', ad: 'Ev', kurum: 'kisisel' }],
  hesaplar: [{ id: 'claude-ana', saglayici: 'claude', etiket: 'Kullanıcı Claude', home: 'varsayilan' }],
  calisanlar: [
    { id: 'genel-mudur', oda: 'oda-1', rol: 'Genel Müdür', tur: 'yonetim', saglayici: 'claude', hesap: 'claude-ana' },
    { id: 'ilac-asistani', oda: 'ev', rol: 'İlaç Asistanı', saglayici: 'claude', hesap: 'claude-ana' },
  ],
};

let dizin: string;
let sunucu: IpcSunucusu;
let istemci: Istemci;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oh-'));
  const soketYolu = join(dizin, 's', 'host.sock');
  const kayitModu = new KayitModu({ takmaAdlar: () => ({ 'Meanval Ofis': 'Ofis', Meanval: 'Kurum 1' }) });
  sunucu = new IpcSunucusu({ soketYolu, token: TOKEN, hostVersion: '1', kayitModu });
  calisanListeMetoduKaydet(sunucu, () => YAML);
  sunucu.metotKaydet(tm('test.modAyarla'), (p) => {
    const d = sunucu.kayitModu.ayarla((p as { acik: boolean }).acik);
    return { acik: d.acik, modRev: d.rev };
  }, { modGecisi: true, sonuc: { sema: KayitModuSonucuSemasi, adIcermez: true } });
  await sunucu.dinle();
  istemci = await Istemci.ac(soketYolu);
  istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
  await istemci.bekle(1);
});

afterEach(async () => {
  istemci.soket.destroy();
  await sunucu.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('mod revizyonu yanıt yazımından önce değişirse', () => {
  it('calisan.liste kapalı mod görünümünü kayıt modu açıldıktan sonra sokete yazmaz', async () => {
    // İki istek tek parçada: ikincisi (mod açma) ilk yanıt yazılmadan işlenir.
    const liste = JSON.stringify({ v: PROTOKOL_SURUMU, id: 'l1', method: 'calisan.liste', params: {} });
    const ac = JSON.stringify({ v: PROTOKOL_SURUMU, id: 'm1', method: 'test.modAyarla', params: { acik: true } });
    istemci.gonder(`${liste}\n${ac}\n`);
    const yanit = await istemci.bul(idIle('l1'));
    await istemci.bul(idIle('m1'));
    expect(sunucu.kayitModu.acik).toBe(true);
    const metin = JSON.stringify(yanit);
    for (const yasak of ['Kullanıcı', 'claude-ana', 'genel-mudur', 'Genel Müdür', 'ilac', 'İlaç']) {
      expect(metin).not.toContain(yasak);
    }
    expect(yanit).toMatchObject({ id: 'l1', ok: false, modRev: 0 });
  });

  it('mod değişmezse calisan.liste olağan yanıtını verir', async () => {
    istemci.gonder({ v: PROTOKOL_SURUMU, id: 'l2', method: 'calisan.liste', params: {} });
    const yanit = await istemci.bul(idIle('l2'));
    expect(yanit).toMatchObject({ id: 'l2', ok: true, modRev: 0 });
    expect(JSON.stringify(yanit)).toContain('Genel Müdür');
  });
});
