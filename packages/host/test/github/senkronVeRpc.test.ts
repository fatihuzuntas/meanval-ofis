import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EKSIK_SENKRON_ETIKETI,
  PROTOKOL_SURUMU,
  type EnvanterListeSonucu,
  type EnvanterSenkronSonucu,
  type Yanit,
} from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { sozlukOlustur } from '../../src/cikis/sozluk.js';
import { dbAc, type Db } from '../../src/db.js';
import { envanterListeKayitGorunumu, envanterSenkronKayitGorunumu } from '../../src/github/kayitModu.js';
import { EnvanterServisi } from '../../src/github/senkron.js';
import { cekirdekMetotlariKaydet } from '../../src/ipc/metotlar.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { tokenOlustur } from '../../src/ipc/token.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { kayitModu002 } from '../../src/migrations/002_kayit_modu.js';
import { intake003 } from '../../src/migrations/003_m1a_intake.js';
import { m1aOutbox004 } from '../../src/migrations/004_m1a_outbox.js';
import { envanter005 } from '../../src/migrations/005_m2_envanter.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { panoKur } from '../../src/yasam/pano.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { tamSahteGh, YAML_TEST } from './yardimci.js';

let dizin: string;
let db: Db;
let yazici: OlayYazici;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ofis-gh-sync-'));
  db = dbAc(join(dizin, 'ofis.db'));
  migrationUygula(db, [cekirdek001, kayitModu002, intake003, m1aOutbox004, envanter005]);
  yazici = new OlayYazici(db);
});

afterEach(async () => {
  vi.useRealTimers();
  yazici.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

async function rpcCagir(istemci: Istemci, id: string, method: string, params: unknown): Promise<Yanit> {
  istemci.gonder({ v: PROTOKOL_SURUMU, id, method, params });
  return (await istemci.bul(idIle(id))) as Yanit;
}

describe('EnvanterServisi: hata dayanıklılığı, 6 saat zamanlayıcı ve kayıt modu', () => {
  it('eksik tohumları doğrular, yeniden adlandırmayı işler ve senkron sırasındaki kullanıcı seçimini korur', async () => {
    const basladi = Promise.withResolvers<void>();
    const ilerle = Promise.withResolvers<void>();
    let kurtarildi = false;
    const gh = tamSahteGh();
    const servis = new EnvanterServisi({
      db, yapilandirmaAl: () => YAML_TEST, remoteOku: async () => null, saat: () => 1_795_300_000_000,
      ghCalistirici: async (arg, sec) => {
        if (arg[1] === '-i' && (arg[2] === 'repos/ozel/eski' || arg[2] === 'repos/ozel/yeni')) {
          basladi.resolve();
          await ilerle.promise;
          return { ok: true, kod: 0, stdout: JSON.stringify({ node_id: 'R_renk', full_name: 'ozel/yeni', archived: true }), stderr: '' };
        }
        if (arg[1] === '-i' && arg[2] === 'repos/ozel/erisim') {
          if (kurtarildi) return { ok: true, kod: 0, stdout: JSON.stringify({ node_id: 'R_erisim', full_name: 'ozel/erisim' }), stderr: '' };
          return { ok: false, kod: 1, stdout: '', stderr: 'HTTP 404 Not Found' };
        }
        return gh(arg, sec);
      },
    });
    servis.depo.tohumIceAktar([
      { fullName: 'ozel/eski', roles: ['collaborator'], suggestedState: 'aktif' },
      { fullName: 'ozel/erisim', roles: ['owner'], suggestedState: 'beklemede' },
    ], 50);

    const senkron = servis.senkron();
    await basladi.promise;
    expect(servis.depo.overrideAyarla('ozel/eski', { durumOverride: 'gecici', kurumOverride: 'meanval' })).toBe(true);
    ilerle.resolve();
    const ilk = await senkron;
    expect(ilk.senkron).toMatchObject({ durum: 'partial', eksikSenkron: true, sonBasariliMs: null });
    expect(ilk.senkron.sayilar.dogrulanamayan).toBe(1);
    expect(JSON.stringify(envanterSenkronKayitGorunumu(ilk))).not.toContain('ozel/erisim');
    expect(servis.depo.repoBul('ozel/erisim')).toMatchObject({ observedAt: 50, metadata: { accessUnverified: true } });
    expect((await servis.liste()).ogeler.find(o => o.fullName === 'ozel/yeni')).toMatchObject({
      id: 'gh-name:ozel/eski', nodeId: 'R_renk', aliases: ['ozel/eski'], effectiveState: 'gecici', isArchived: true,
      suggestedState: 'aktif', stateSource: 'override', kurumId: 'meanval',
    });
    kurtarildi = true;
    const ikinci = await servis.senkron();
    expect(ikinci).toMatchObject({ toplamKayit: ilk.toplamKayit, senkron: { durum: 'complete', eksikSenkron: false } });
    expect(servis.depo.repoBul('ozel/erisim')).toMatchObject({
      id: 'gh-name:ozel/erisim', nodeId: 'R_erisim', metadata: { accessUnverified: false },
    });
    expect((await servis.liste()).sonSenkron?.id).toBe(ikinci.senkron.id);
  });

  it('kota/SSO/ağ hatasında eski kayıtları silmez ve "eksik senkron" etiketi üretir', async () => {
    let simdi = 1_795_300_000_000;
    let aktifGh = tamSahteGh();
    const servis = new EnvanterServisi({
      db,
      ghCalistirici: (arg, sec) => aktifGh(arg, sec),
      yapilandirmaAl: () => YAML_TEST,
      yayinci: yazici,
      saat: () => simdi,
    });

    const ilk = await servis.senkron({ elle: true });
    expect(ilk.senkron.durum).toBe('complete');
    expect(ilk.senkron.eksikSenkron).toBe(false);
    expect(ilk.senkron.bosOrgler).toEqual(['techcrewsoftware']);
    expect(ilk.toplamKayit).toBe(5);

    // 1. SSO 403 hatası → partial + eksik senkron + eski 5 kayıt durur
    simdi += 10_000;
    aktifGh = tamSahteGh({ ssoOrg: 'sso-org' });
    const ssoSonuc = await servis.senkron({ elle: true });
    expect(ssoSonuc.senkron.durum).toBe('partial');
    expect(ssoSonuc.senkron.eksikSenkron).toBe(true);
    expect(ssoSonuc.senkron.eksikSenkronEtiketi).toBe(EKSIK_SENKRON_ETIKETI);
    expect(ssoSonuc.senkron.kisitliOrgler).toEqual(['sso-org']);
    expect(ssoSonuc.toplamKayit).toBe(5);

    // 2. Kota (429) ve ağ hatasında eski kayıtlar ASLA silinmez
    simdi += 10_000;
    aktifGh = tamSahteGh({ kotaHatasi: true });
    const kotaSonuc = await servis.senkron({ elle: true });
    expect(kotaSonuc.senkron.durum).toBe('error');
    expect(kotaSonuc.senkron.eksikSenkron).toBe(true);
    expect(kotaSonuc.senkron.eksikSenkronEtiketi).toBe(EKSIK_SENKRON_ETIKETI);
    expect(kotaSonuc.toplamKayit).toBe(5);

    const liste = await servis.liste();
    expect(liste.toplamSayi).toBe(5);
    expect(liste.eksikSenkron).toBe(true);
    expect(liste.eksikSenkronEtiketi).toBe(EKSIK_SENKRON_ETIKETI);
    expect(liste.ogeler.every((o) => o.accessUnverified)).toBe(true);
  });

  it('github.senkronSaat (6 saat) aralığıyla zamanlayıcı çalışır ve durdurulur', async () => {
    vi.useFakeTimers();
    let cagriSayisi = 0;
    const servis = new EnvanterServisi({
      db,
      ghCalistirici: async (arg) => {
        if (arg[0] === 'api' && arg[1]?.includes('affiliation=owner')) cagriSayisi++;
        return tamSahteGh()(arg);
      },
      yapilandirmaAl: () => YAML_TEST,
      saat: () => Date.now(),
    });

    expect(servis.aralikMs).toBe(6 * 60 * 60 * 1000);
    await servis.baslat();
    expect(servis.calisiyor).toBe(true);
    expect(cagriSayisi).toBe(1);

    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
    expect(cagriSayisi).toBe(2);

    servis.durdur();
    expect(servis.calisiyor).toBe(false);
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
    expect(cagriSayisi).toBe(2);
  });

  it('kayıt modu görünümü YİLDİZ/İNCİ, lig/ekin ve özel erişim verisini gizler', async () => {
    const servis = new EnvanterServisi({
      db,
      ghCalistirici: tamSahteGh({ ssoOrg: 'yildiz-ozel-org' }),
      yapilandirmaAl: () => YAML_TEST,
      yayinci: yazici,
    });
    const senkronHam = await servis.senkron({ elle: true });
    const listeHam = await servis.liste();
    expect(listeHam.ogeler.map((o) => o.fullName)).toContain('ornek-sahip/yildiz');
    expect(listeHam.ogeler.map((o) => o.fullName)).toContain('ornekkullanici/yildiz-yardim-platform');

    const senkronGizli = envanterSenkronKayitGorunumu(senkronHam);
    const listeGizli = envanterListeKayitGorunumu(listeHam);
    const tumMetin = JSON.stringify({ senkronGizli, listeGizli }).toLowerCase();
    for (const yasak of [
      'yildiz', 'inci', 'ekin', 'bilge-lig', 'ornek-sahip', 'ornekkullanici', 'meanval', 'yildiz-ozel-org', '/users/kullanici',
    ]) {
      expect(tumMetin).not.toContain(yasak);
    }
    for (const o of listeGizli.ogeler.filter((x) => x.isPrivate)) {
      expect(o.viewerPermission).toBeNull();
      expect(o.katkilar).toEqual([]);
      expect(o.rozetler.katkiEtiketi).toBeNull();
    }
    yazici.flush();
    const olaylar = db.all<{ payload: string }>("SELECT payload FROM event WHERE type = 'inventory.sync'");
    expect(olaylar).toHaveLength(1);
    expect(olaylar[0]?.payload.toLowerCase()).not.toMatch(/yildiz|inci|ekin|lig|kullanici/);
  });

  it('kayıt modunda envanter kartları yaşam panosundaki kurum kimliğini kullanır', async () => {
    const servis = new EnvanterServisi({
      db, ghCalistirici: tamSahteGh(), yapilandirmaAl: () => YAML_TEST,
    });
    await servis.senkron({ elle: true });
    const liste = await servis.liste();
    const kurum = Object.keys(YAML_TEST.kurumlar)[1]!;
    const kart = liste.ogeler[0]!;
    const gizli = envanterListeKayitGorunumu({ ...liste, ogeler: [
      { ...kart, id: 'yerel', kurumId: kurum, projeId: 'p1' },
      { ...kart, id: 'uzak', kurumId: kurum, projeId: null },
    ] }, YAML_TEST.kurumlar);
    const pano = panoKur(YAML_TEST, true, () => ({ git: null, ipucu: null }));
    expect(gizli.ogeler.map(k => k.kurumId)).toEqual([pano.kurumlar[1]?.id, pano.kurumlar[1]?.id]);
  });

  it('IPC sunucusu: envanter.senkron ve envanter.liste çalışır, kayıt modunda sızma olmaz', async () => {
    const servis = new EnvanterServisi({
      db,
      ghCalistirici: tamSahteGh({ ssoOrg: 'yildiz-ozel-org' }),
      yapilandirmaAl: () => YAML_TEST,
      yayinci: yazici,
    });

    const kayitModu = new KayitModu({ takmaAdlar: () => sozlukOlustur(YAML_TEST) });
    const soketYolu = join(dizin, 'host.sock');
    const token = tokenOlustur();
    const sunucu = new IpcSunucusu({ soketYolu, token, hostVersion: '0.0.0', kayitModu });
    cekirdekMetotlariKaydet({ sunucu, yayinci: yazici, hostVersion: '0.0.0', envanterServisi: servis });
    await sunucu.dinle();

    const istemci = await Istemci.ac(soketYolu);
    try {
      istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol: 'ui' });
      await istemci.bekle(1);

      const senkronYanit = await rpcCagir(istemci, 'i1', 'envanter.senkron', { elle: true });
      expect(senkronYanit.ok).toBe(true);
      if (senkronYanit.ok) {
        expect((senkronYanit.result as EnvanterSenkronSonucu).toplamKayit).toBe(5);
      }

      kayitModu.ayarla(true);
      const listeYanit = await rpcCagir(istemci, 'i2', 'envanter.liste', {});
      expect(listeYanit.ok).toBe(true);
      const metin = JSON.stringify(listeYanit).toLowerCase();
      for (const yasak of ['yildiz', 'inci', 'ekin', 'bilge-lig', 'ornekkullanici', 'ornek-sahip']) {
        expect(metin).not.toContain(yasak);
      }
      if (listeYanit.ok) {
        expect((listeYanit.result as EnvanterListeSonucu).ogeler).toHaveLength(5);
      }
    } finally {
      istemci.soket.destroy();
      await sunucu.kapat();
    }
  });
});
