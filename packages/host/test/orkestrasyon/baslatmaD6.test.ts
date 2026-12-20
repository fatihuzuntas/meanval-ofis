import { realpathSync } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { sabitHesapDizini } from '../../src/adapters/ortak/hesapDizini.js';
import { izinliProjeler } from '../../src/orkestrasyon/cozum.js';
import * as profiller from '../../src/orkestrasyon/profil.js';
import { pidKaydiYaz } from '../../src/orkestrasyon/surecKaydi.js';
import { kosuYetenekProfili } from '../../src/orkestrasyon/yetenekKapisi.js';
import { YetenekDeposu } from '../../src/yetenek/depo.js';
import { commitAt, depoKur, git, kumKur, temelOrtam } from '../git/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum } from './yardimci.js';

const dizinler: string[] = [];
const kurulumlar: Kurulum[] = [];
const gecici = async () => {
  const dizin = await geciciDizin();
  dizinler.push(dizin);
  return dizin;
};
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const k of kurulumlar.splice(0)) {
    await k.servis.durdur();
    k.yazici.kapat();
    k.db.kapat();
  }
  for (const d of dizinler.splice(0)) await rm(d, { recursive: true, force: true });
});

it('profil okunurken iptal edilen koşu adaptöre ulaşmaz', async () => {
  const adaptor = new SahteAdaptor('claude', () => ({}));
  const k = await kur(await gecici(), kayit(adaptor));
  kurulumlar.push(k);
  const ilk = await k.servis.olustur({ calisanId: 'yazar', prompt: 'İptal edilecek' });
  const okumaBasladi = Promise.withResolvers<void>();
  const bitir = Promise.withResolvers<void>();
  const oku = profiller.profilOku;
  vi.spyOn(profiller, 'profilOku').mockImplementationOnce(async (dizin, runId) => {
    okumaBasladi.resolve();
    await bitir.promise;
    return oku(dizin, runId);
  });
  await k.servis.baslat();
  await okumaBasladi.promise;
  expect(k.servis.iptal({ gorevId: ilk.gorevId }).iptal).toBe(true);
  bitir.resolve();
  const ikinci = await k.servis.olustur({ calisanId: 'yazar', prompt: 'Çalışacak' });
  await bekle(() => durum(k.db, ikinci.kosuId) === 'bitti');
  expect(durum(k.db, ilk.kosuId)).toBe('iptal');
  expect(adaptor.tanimlar.map(t => t.runId)).toEqual([ikinci.kosuId]);
});

it('profilde hesap dizini sabit kalır, durum belirtilmeyen proje tum-aktif kümesine girmez', async () => {
  const adaylar: (string | undefined)[] = [];
  const cwd = await gecici();
  const ilk = join(cwd, 'hesap1');
  const ikinci = join(cwd, 'hesap2');
  await mkdir(ilk);
  await mkdir(ikinci);
  const adaptor = new SahteAdaptor('codex', t => {
    adaylar.push(sabitHesapDizini(t, () => ikinci));
    return {};
  });
  const k = await kur(cwd, kayit(adaptor));
  kurulumlar.push(k);
  const hesap = k.veri.hesaplar!.find(h => h.id === 'codex-ana')!;
  hesap.home = ilk;
  const gorev = await k.servis.olustur({ calisanId: 'kukla', prompt: 'Çalış' });
  hesap.home = ikinci;
  delete k.veri.projeler!['kukla']!.durum;
  expect(izinliProjeler(k.veri, 'tum-aktif').has('kukla')).toBe(false);
  await k.servis.baslat();
  await bekle(() => durum(k.db, gorev.kosuId) === 'bitti');
  expect(adaylar).toEqual([realpathSync(ilk)]);
});

it('Codex koşusu bittiğinde host temiz depodaki çıktıyı yerel commit yapar', async () => {
  const kum = kumKur('ofis-orkestra-commit-');
  dizinler.push(kum.kok);
  const env = temelOrtam(kum);
  vi.stubEnv('GIT_CONFIG_GLOBAL', kum.globalConfig);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  const depo = depoKur(kum, 'proje', env);
  commitAt(depo, 'not.txt', 'İlk not', env);
  const adaptor = new SahteAdaptor('codex', () => ({
    olaylar: [{ type: 'done', rapor: 'Yerel doğrulama notunu ekle' }],
  }));
  const baslat = adaptor.baslat.bind(adaptor);
  vi.spyOn(adaptor, 'baslat').mockImplementation((t, yay) => {
    const tutamac = baslat(t, yay);
    // Codex `file_change` olayı yolu bildirir; host yalnız bildirilen değişikliği kaydeder.
    return { ...tutamac, degisenYollar: () => ['test-notu.txt'], bitti: tutamac.bitti.then(async sonuc => {
      await writeFile(join(depo, 'test-notu.txt'), 'Sahte doğrulama');
      return sonuc;
    }) };
  });
  const k = await kur(dirname(depo), kayit(adaptor));
  kurulumlar.push(k);
  await k.servis.baslat();
  const gorev = await k.servis.olustur({ calisanId: 'kukla', prompt: 'Doğrulama notu ekle' });
  await bekle(() => durum(k.db, gorev.kosuId) === 'bitti', 20_000);
  expect(git(depo, ['log', '-1', '--format=%s'], env).trim()).toBe('Yerel doğrulama notunu ekle');
  expect(git(depo, ['status', '--porcelain'], env)).toBe('');
}, 60_000);

it('yetenek kapısı gerçek sağlayıcıyı, hesabı ve proje profilini arar; devamda yeniden denetler', async () => {
  const k = await kur(await gecici(), kayit(new SahteAdaptor('codex', () => ({})), new SahteAdaptor('claude', () => ({}))));
  kurulumlar.push(k);
  const ilk = await k.servis.olustur({ calisanId: 'kukla', prompt: 'Normal görev' });
  const p = (await profiller.profilOku(k.servis.kosularDizini, ilk.kosuId))!;
  const depo = new YetenekDeposu(k.db);
  const kanit = {
    capabilityId: 'resim_uret', provider: 'codex', accountRef: p.hesapId, model: p.model, transport: 'cli',
    providerVersion: null, profileHash: kosuYetenekProfili(p), status: 'available', evidenceLevel: 'denendi',
    evidenceRef: null, observedAt: Date.now(), result: {},
  } as const;
  depo.ekle({ ...kanit, accountRef: 'baska-hesap' });
  depo.ekle({ ...kanit, profileHash: kosuYetenekProfili({ ...p, projeId: 'baska-proje', kalkan: !p.kalkan }) });
  const istek = { calisanId: 'kukla', prompt: 'Çiz', yetenek: kanit.capabilityId };
  await expect(k.servis.olustur(istek)).rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
  const dogru = depo.ekle(kanit);
  const gorev = await k.servis.olustur(istek);
  expect(await profiller.profilOku(k.servis.kosularDizini, gorev.kosuId)).toMatchObject({
    yetenekProfili: { yetenek: { probeId: dogru.id } },
  });
  await expect(k.servis.olustur({ ...istek, calisanId: 'yazar' })).rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
  k.servis.iptal({ gorevId: gorev.gorevId });
  depo.ekle({ ...kanit, status: 'stale' });
  await expect(k.servis.devamEt({ gorevId: gorev.gorevId })).rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
});

it('açılışta süreç grubu kalmadığı doğrulanan koşunun kanca dizinini temizler', async () => {
  const cwd = await gecici();
  const k = await kur(cwd, kayit(new SahteAdaptor('claude', () => ({}))));
  kurulumlar.push(k);
  const eski = await k.servis.olustur({ calisanId: 'yazar', prompt: 'Kancalı görev' });
  k.servis.iptal({ gorevId: eski.gorevId });
  const kancalar = join(cwd, 'veri', 'git-kanca');
  const eskiKanca = join(kancalar, eski.kosuId);
  const belirsiz = join(kancalar, 'dogrulanmamis');
  await mkdir(eskiKanca, { recursive: true });
  await mkdir(belirsiz);
  const pgid = 2_000_000_000;
  await pidKaydiYaz(k.servis.kosularDizini, eski.kosuId, { pid: pgid, pgid, baslangicMs: 1, hostPid: 1 });
  await k.servis.baslat();
  await expect(stat(eskiKanca)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(belirsiz)).resolves.toBeDefined();
});
