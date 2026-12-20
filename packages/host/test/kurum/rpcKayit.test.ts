// Kapı raporu: `kurum.eslemeKartlari` kayıt modunda genel sunum()'dan geçince `secenekler: ['meanval', ...]`
// takma ada dönüp şemayı düşürüyordu. Yapı bilen sunum kayıt modunda kart vermez (yol, repo, proje adı taşır).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KurumEslemeKartlariSonucuSemasi, type SonucSozlesmesi } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { Isleyici } from '../../src/ipc/tipler.js';
import { KurumEsleme } from '../../src/kurum/esleme.js';
import { kurumMetotlariKaydet } from '../../src/kurum/rpc.js';
import { testKur } from '../intake/m1aYardimci.js';

let kok: string;
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'kurum-rpc-')); });
afterEach(() => { rmSync(kok, { recursive: true, force: true }); });

const cagri = {
  baglantiNo: 1, rol: 'ui' as const, runId: null, olayGonder: () => 'gonderildi' as const,
  kapaninca: () => undefined, yanittanSonra: () => undefined, cerceveGonder: () => true,
};

function kur() {
  const f = testKur(kok, vi.fn<typeof fetch>());
  const adaylar = [{ projeId: 'kanarya-proje', proje: { yol: '/tmp/kanarya-yol', repoId: 'kanarya/repo', hassas: false, port: 4321 } }];
  const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmayan.sock', token: 'cd'.repeat(32), hostVersion: 'test' });
  const kaydet = vi.spyOn(sunucu, 'metotKaydet');
  kurumMetotlariKaydet(sunucu, new KurumEsleme(f.config, () => adaylar));
  const k = kaydet.mock.calls.find(([ad]) => ad === 'kurum.eslemeKartlari');
  const sozlesme: SonucSozlesmesi | undefined = k?.[2]?.sonuc;
  const isleyici: Isleyici | undefined = k?.[1];
  if (!isleyici || !sozlesme) throw new Error('kurum.eslemeKartlari yok');
  return { sunucu, isleyici, sozlesme };
}

it('mod istek sırasında kapansa da kayıt modu yanıtı şemaya uygun boş liste; ad, yol ve repo çıkmaz', async () => {
  const { sunucu, isleyici, sozlesme } = kur();
  const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1' }) });
  mod.ayarla(true);
  const baslangic = mod.anlik();
  // İşleyici kapalı modda çalıştı (gerçek kartlar), yanıt istek başındaki açık modla süzülür.
  const result = await isleyici({}, cagri);
  expect(sunucu.kayitModu.acik).toBe(false);
  expect(result).toMatchObject([{ projeId: 'kanarya-proje', secenekler: ['meanval', 'diger'] }]);
  const y = cikisaHazirla({
    tur: 'yanit', yanit: { id: 'r1', ok: true, result }, baslangic, adIcermez: sozlesme.adIcermez, sunum: sozlesme.sunum,
  }, mod);
  if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
  expect(KurumEslemeKartlariSonucuSemasi.parse(y.result)).toEqual([]);
  expect(JSON.stringify(y)).not.toMatch(/kanarya/i);
});

it('kayıt modu açıkken işleyici boş liste döner ve çıkıştan geçer; kapalıyken kartlar değişmeden çıkar', async () => {
  const { sunucu, isleyici, sozlesme } = kur();
  const mod = new KayitModu({ takmaAdlar: () => ({ Meanval: 'Kurum 1' }) });
  const cik = async () => {
    const result = await isleyici({}, cagri);
    const y = cikisaHazirla({
      tur: 'yanit', yanit: { id: 'r', ok: true, result }, baslangic: mod.anlik(),
      adIcermez: sozlesme.adIcermez, sunum: sozlesme.sunum,
    }, mod);
    if (!y.ok) throw new Error(`Çıkış hata verdi: ${y.hata.kod}`);
    return KurumEslemeKartlariSonucuSemasi.parse(y.result);
  };
  expect(await cik()).toMatchObject([{ projeId: 'kanarya-proje', onerilenKurumId: 'meanval', secenekler: ['meanval', 'diger'] }]);
  mod.ayarla(true);
  sunucu.kayitModu.ayarla(true);
  expect(await cik()).toEqual([]);
});
