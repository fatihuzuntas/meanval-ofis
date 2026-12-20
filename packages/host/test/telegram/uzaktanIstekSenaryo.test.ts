// Uçtan uca: Telegram `/çalıştır` → dış eylemli profil → masaüstü kartı (gerçek ÇALIŞTIR servisi deposu) →
// masaüstü onayı sabit planla `baslat` yolundan yürür; onaydan önce plan değişirse yürümez.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projeCozucu } from '../../src/baslat/projeler.js';
import { uzaktanKomutlarKur } from '../../src/baslat/uzaktanKomut.js';
import { CalistirServisi } from '../../src/calistir/servis.js';
import { uzaktanGuvenliMi } from '../../src/calistir/uzaktanGuvenlik.js';
import type { Db } from '../../src/db.js';
import { uzaktanIstekKarar } from '../../src/telegram/uzaktanIstekler.js';
import { dbKur } from '../calistir/yardimci.js';

const KOMUT = 'sleep 30';
let kok: string;
let db: Db;
let servis: CalistirServisi;
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'ui-snr-'));
  db = dbKur();
});
afterEach(async () => {
  for (const r of db.all<{ id: string }>("SELECT id FROM proc WHERE status NOT IN ('durdu','coktu')")) {
    await servis.durdur(r.id).catch(() => undefined);
  }
  servis.kapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

async function kur(komut = KOMUT) {
  const dizin = join(kok, 'web');
  await mkdir(dizin, { recursive: true });
  await writeFile(join(dizin, 'package.json'), JSON.stringify({ name: 'web', scripts: { dev: 'vite' } }));
  let veri: OfisYaml = OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    projeler: { web: { kurum: 'meanval', yol: dizin, port: 4300, calistir: [{ id: 'dev', ad: 'Dev', komut, uzaktanGuvenli: true }] } },
    telegram: { etkin: true, gelenKomutlar: true, uzaktanCalistir: { web: 'dev' } },
  });
  servis = new CalistirServisi({
    db, veriDizini: join(kok, 'veri'), yokla: async () => false, projeCoz: projeCozucu(() => veri),
    kabuk: { yol: '/bin/sh', argumanlar: ['-c'] }, ortam: { PATH: '/usr/bin:/bin', HOME: kok },
    araliklar: { hazirlik: 60_000, saglik: 60_000, durdurBekle: 2_000 },
  });
  const uzak = uzaktanKomutlarKur(() => veri, { yaz: () => 1 }, () => undefined);
  uzak.bagla({ simdi: { durum: () => { throw new Error('kullanılmaz'); } }, calistir: servis });
  const degistir = (f: (v: OfisYaml) => OfisYaml): void => { veri = OfisYamlSemasi.parse(f(veri)); };
  return { uzak, degistir };
}

describe('masaüstü onay kartı uçtan uca', () => {
  it('beyaz liste dışı profil telefondan başlamaz; masaüstü onayıyla aynı planla başlar', async () => {
    expect(uzaktanGuvenliMi(KOMUT, { dev: 'vite' })).toBe(false);
    const { uzak } = await kur();
    expect(await uzak.kaynak.calistir('web')).toBe('masaustu_karti');
    const [istek] = servis.uzaktanIstekler.liste();
    expect(istek).toMatchObject({ projeId: 'web', neden: 'dis_eylem', plan: { komut: KOMUT, cwd: '.' }, onaylanabilir: true });
    const s = await uzaktanIstekKarar(servis.uzaktanIstekler, servis, { istekId: istek?.istekId ?? '', karar: 'onayla' }, false);
    expect(s).toMatchObject({ durum: 'baslatildi' });
    expect(servis.yonetici.liste('web').map((p) => p.procId)).toContain(s.procId);
    expect(servis.uzaktanIstekler.liste()).toEqual([]);
  });

  it('onaydan önce profil komutu değişirse başlatılmaz (calistir_plan_degisti)', async () => {
    const { uzak, degistir } = await kur();
    expect(await uzak.kaynak.calistir('web')).toBe('masaustu_karti');
    const [istek] = servis.uzaktanIstekler.liste();
    degistir((v) => ({ ...v, projeler: { web: { ...v.projeler?.['web'], kurum: 'meanval', calistir: [{ id: 'dev', ad: 'Dev', komut: 'sleep 31' }] } } }));
    await expect(uzaktanIstekKarar(servis.uzaktanIstekler, servis, { istekId: istek?.istekId ?? '', karar: 'onayla' }, false))
      .rejects.toMatchObject({ kod: 'calistir_plan_degisti' });
    expect(db.all("SELECT id FROM proc WHERE status NOT IN ('durdu','coktu')")).toEqual([]);
  });
});
