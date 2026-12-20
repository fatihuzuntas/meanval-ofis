// Onay kartı kapsamı: kartta görünmeyen hiçbir değişiklik onayla uygulanmaz; rutin etkinleştirme ve
// zamanlama değişikliği kartta listelenir ve onaya dek uygulanmaz.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDocument, type Document } from 'yaml';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { OfisYamlSemasi } from '@ofis/contracts';
import { farkSiniflandir, yolMetni } from '../../src/config/onayBandi.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { kurulumOnayla } from './kurulum.js';

const BU_DIZIN = dirname(fileURLToPath(import.meta.url));
const GECERLI_FIXTURE = join(BU_DIZIN, '..', 'fixtures', 'config', 'gecerli-v4.yaml');
const geciciDizinler: string[] = [];

afterEach(async () => {
  await Promise.all(geciciDizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

/** Rutinli onaylı taban kurar; düzenleyici belgeyi değiştirir, yükleyici onay_bekliyor döner. */
async function duzenlemeyleYukle(duzenle: (b: Document) => void): Promise<ConfigYukleyici> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-kart-'));
  geciciDizinler.push(dizin);
  const yol = join(dizin, 'ofis.yaml');
  await cp(GECERLI_FIXTURE, yol);
  const belge = parseDocument(await readFile(yol, 'utf8'));
  belge.set('rutinler', belge.createNode([
    { id: 'sabah', her: 'gun', saat: '09:00', calisan: 'crm-vitrin', etkin: false },
    { id: 'aksam', her: 'gun', saat: '18:00', calisan: 'ark-sso', etkin: true },
  ]));
  await writeFile(yol, belge.toString());
  const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
  await kurulumOnayla(yukleyici);
  duzenle(belge);
  await writeFile(yol, belge.toString());
  expect((await yukleyici.yukle('izleyici')).durum).toBe('onay_bekliyor');
  return yukleyici;
}

/** Onay, etkin görünümden bekleyen yapılandırmaya geçiştir; her geçiş kartta (önek eşleşmesiyle) yer almalı. */
function kartaGirmeyenler(y: ConfigYukleyici): string[] {
  const bekleyen = y.bekleyenOnay();
  const etkin = y.etkinYapilandirma();
  if (!bekleyen || !etkin) throw new Error('bekleyen onay yok');
  const kart = bekleyen.onayGerekli.map((d) => yolMetni(d.yol));
  const fark = farkSiniflandir(etkin, bekleyen.yeni);
  return [...fark.serbest, ...fark.onayGerekli].map((d) => yolMetni(d.yol))
    .filter((yol) => !kart.some((k) => yol === k || yol.startsWith(`${k}.`) || k.startsWith(`${yol}.`)));
}

describe('onay kartı kapsamı', () => {
  it('rutin etkinleştirme ve saat değişikliği kartta listelenir, onaya dek uygulanmaz', async () => {
    const y = await duzenlemeyleYukle((b) => {
      b.setIn(['rutinler', 0, 'etkin'], true);
      b.setIn(['rutinler', 0, 'saat'], '03:00');
      b.setIn(['rutinler', 1, 'saat'], '23:30');
    });
    const kart = y.bekleyenOnay()?.onayGerekli.map((d) => yolMetni(d.yol)) ?? [];
    expect(kart).toEqual(expect.arrayContaining(['rutinler.sabah.etkin', 'rutinler.sabah.saat', 'rutinler.aksam.saat']));
    const rutinler = y.etkinYapilandirma()?.rutinler;
    expect(rutinler?.find((r) => r.id === 'sabah')).toMatchObject({ etkin: false, saat: '09:00' });
    expect(rutinler?.find((r) => r.id === 'aksam')).toMatchObject({ etkin: true, saat: '18:00' });
    expect(kartaGirmeyenler(y)).toEqual([]);
  });

  it('rutini kapatmak ve silmek onay istemez', () => {
    const eski = OfisYamlSemasi.parse({
      surum: 4, ofis: { ad: 'O', takmaAd: 'O', saatDilimi: 'Europe/Istanbul' },
      kurumlar: { meanval: { ad: 'M', takmaAd: 'A', renk: '#2F80ED' }, kisisel: { ad: 'K', takmaAd: 'Ö', renk: '#56CCF2' } },
      odalar: [{ id: 'beyin', ad: 'Beyin' }], hesaplar: [{ id: 'c', saglayici: 'claude', home: 'varsayilan' }],
      calisanlar: [{ id: 'p', oda: 'beyin', rol: 'P', saglayici: 'claude', hesap: 'c', erisim: 'aracsiz' }],
      rutinler: [{ id: 'r1', her: 'gun', saat: '09:00', calisan: 'p', etkin: true }, { id: 'r2', her: 'gun', saat: '10:00', calisan: 'p' }],
    });
    const yeni = OfisYamlSemasi.parse({ ...eski, rutinler: [{ id: 'r1', her: 'gun', saat: '09:00', calisan: 'p', etkin: false }] });
    const fark = farkSiniflandir(eski, yeni);
    expect(fark.onayGerekli).toEqual([]);
  });

  it('genel kural: maske geçersiz kalıp onaylıya dönse de onayın uygulayacağı her değişiklik kartta görünür', async () => {
    const y = await duzenlemeyleYukle((b) => {
      // Yeni panel (onaylı değil) maskelenince ona bağlanan proje şemayı bozar → onaylı tabana dönülür.
      const paneller = b.getIn(['ortamlar', 'coolify']) as { add: (d: unknown) => void };
      paneller.add(b.createNode({ id: 'yeni', kurum: 'meanval', url: 'https://yeni.example.com', sir: 'ofis.coolify.yeni.ro' }));
      b.setIn(['projeler', 'crm-vitrin', 'canli'], b.createNode({ coolify: { panel: 'yeni' } }));
      b.setIn(['ofis', 'ad'], 'Gizli Ad');
      b.setIn(['rutinler', 1, 'etkin'], false);
    });
    expect(y.etkinYapilandirma()?.ofis.ad).toBe('Meanval Ofis');
    expect(kartaGirmeyenler(y)).toEqual([]);
    const ad = y.bekleyenOnay()?.onayGerekli.find((d) => yolMetni(d.yol) === 'ofis.ad');
    expect(ad?.aciklama).toContain('Onayla birlikte uygulanır');
  });

  it('genel kural: karışık düzenlemelerde kartta olmayan geçiş kalmaz', async () => {
    const y = await duzenlemeyleYukle((b) => {
      b.setIn(['kalkan', 'varsayilan'], 'kapali');
      b.setIn(['ofis', 'takmaAd'], 'Yeni Takma');
      b.setIn(['rutinler', 0, 'calisan'], 'ark-sso');
      b.setIn(['rutinler', 1, 'telafi'], 'calistir');
      b.setIn(['projeler', 'ark-sso', 'port'], 4111);
    });
    expect(kartaGirmeyenler(y)).toEqual([]);
    const kart = y.bekleyenOnay()?.onayGerekli.map((d) => yolMetni(d.yol)) ?? [];
    expect(kart).toEqual(expect.arrayContaining(['rutinler.sabah.calisan', 'rutinler.aksam.telafi']));
  });
});
