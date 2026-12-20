import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EK_PARCA_BAYT, EkYukleSonucuSemasi, GorevOlusturSonucuSemasi } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { MAKS_SATIR_BAYT, satirYap } from '../../src/ipc/cerceve.js';
import { gorevEkDizini } from '../../src/yollar.js';
import {
  acikYaml, baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur,
} from '../entegrasyon/yardimci.js';
import { png } from './yardimci.js';

const temizlik: (() => unknown)[] = [];

afterEach(async () => {
  for (const temizle of temizlik.splice(0).reverse()) await temizle();
});

it('IPC altı parçada 3 MiB PNG alır, göreve bağlar ve kayıt modunda yeni ekleri reddeder', async () => {
  const dizin = await mkdtemp(join(tmpdir(), 'oek-'));
  temizlik.push(() => rm(dizin, { recursive: true, force: true }));
  const k = await kurulumHazirla(dizin, acikYaml);
  const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
  const cagir = await baglan(host, temizlik);
  await ilkKurulumuOnayla(cagir);

  const resim = png(3 * 1024 * 1024);
  for (let i = 0; i < 6; i += 1) {
    const b64 = resim.subarray(i * EK_PARCA_BAYT, (i + 1) * EK_PARCA_BAYT).toString('base64');
    const params = { ekId: 'ek-1', sira: i, toplam: 6, b64 };
    expect(Buffer.byteLength(satirYap({ v: 1, id: String(i), method: 'ek.yukle', params }))).toBeLessThan(MAKS_SATIR_BAYT);
    const yanit = await cagir('ek.yukle', params);
    expect(yanit['ok']).toBe(true);
    expect(EkYukleSonucuSemasi.parse(yanit['result'])).toEqual({ ekId: 'ek-1', sonrakiSira: i + 1, tamamlandi: i === 5 });
  }
  const kok = join(k.veri, 'ekler');
  const gelen = join(kok, 'gelen', 'ek-1');
  expect((await stat(dirname(gelen))).mode & 0o777).toBe(0o700);
  expect((await stat(gelen)).mode & 0o777).toBe(0o600);

  const istek = { calisanId: 'is-kabul', prompt: 'Görseli incele', ekler: ['ek-1'] };
  const gorevYaniti = await cagir('gorev.olustur', istek);
  expect(gorevYaniti['ok']).toBe(true);
  const { gorevId } = GorevOlusturSonucuSemasi.parse(gorevYaniti['result']);
  const sha = createHash('sha256').update(resim).digest('hex');
  // Görev eki veri dizini dışında (`<veri>-ekler/gorev/<gorevId>`); `gelen` içeride kalır.
  const yol = join(gorevEkDizini(k.veri, gorevId), `1-${sha.slice(0, 8)}.png`);
  expect(yol.startsWith(`${k.veri}/`)).toBe(false);
  expect((await stat(dirname(yol))).mode & 0o777).toBe(0o700);
  expect((await stat(yol)).mode & 0o777).toBe(0o600);
  expect((await readFile(yol)).equals(resim)).toBe(true);
  expect(JSON.stringify(gorevYaniti)).not.toContain(yol);
  await expect(stat(gelen)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await cagir('gorev.olustur', istek)).toMatchObject({ ok: false, hata: { kod: 'ek_kullanildi' } });

  host.sunucu.kayitModu.ayarla(true);
  expect(await cagir('ek.yukle', { ekId: 'gizli', sira: 0, toplam: 1, b64: png().toString('base64') }))
    .toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  expect(await cagir('gorev.olustur', istek)).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  await expect(stat(join(kok, 'gelen', 'gizli'))).rejects.toMatchObject({ code: 'ENOENT' });
});
