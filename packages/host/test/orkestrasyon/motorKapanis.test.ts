// Önceki dalganın açıkları (W8b): `durdur()` süren yürütmeyi ve adım sonu dinleyicisini bekler
// (kapanışta "database is not open" yok); bitmiş koşunun kanca dizini, süreç grubu kalmadığı
// doğrulanınca çalışma sırasında (açılışı beklemeden) silinir.
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as uyu } from 'node:timers/promises';
import { afterEach, expect, it } from 'vitest';
import { pidKaydiYaz } from '../../src/orkestrasyon/surecKaydi.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum } from './yardimci.js';

const dizinler: string[] = [];
const kurulumlar: Kurulum[] = [];
afterEach(async () => {
  for (const k of kurulumlar.splice(0)) {
    await k.servis.durdur();
    k.yazici.kapat();
    k.db.kapat();
  }
  for (const d of dizinler.splice(0)) await rm(d, { recursive: true, force: true });
});

it('durdur süren koşunun görev sonunu ve adım sonu dinleyicisini bekler; ardından DB kapanabilir', async () => {
  const dizin = await geciciDizin();
  dizinler.push(dizin);
  const k = await kur(dizin, kayit(new SahteAdaptor('claude', () => ({ olaylar: [{ type: 'started' }], asili: true }))));
  await k.servis.baslat();
  const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'Uzun iş' });
  await bekle(() => durum(k.db, g.kosuId) === 'calisiyor');
  let dinleyiciBitti = false;
  k.servis.adimSonuDinle(async () => {
    await uyu(50);
    k.db.get('SELECT 1 AS bir'); // kapanmış DB burada fırlatırdı
    dinleyiciBitti = true;
  });
  await k.servis.durdur();
  expect(dinleyiciBitti).toBe(true);
  expect(durum(k.db, g.kosuId)).toBe('interrupted');
  k.yazici.kapat();
  k.db.kapat();
});

it('bitmiş koşunun kanca dizini, grup kalmadığı doğrulanınca tikte silinir; doğrulanamayan kalır', async () => {
  const dizin = await geciciDizin();
  dizinler.push(dizin);
  const k = await kur(dizin, kayit(new SahteAdaptor('claude', () => ({ olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }))));
  kurulumlar.push(k);
  await k.servis.baslat();
  const kok = join(dizin, 'veri', 'git-kanca');
  const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'Kancalı iş' });
  const kayitsiz = await k.servis.olustur({ calisanId: 'yazar', prompt: 'Pid kaydı yok' });
  await mkdir(join(kok, g.kosuId), { recursive: true });
  await mkdir(join(kok, kayitsiz.kosuId), { recursive: true });
  await bekle(() => durum(k.db, g.kosuId) === 'bitti' && durum(k.db, kayitsiz.kosuId) === 'bitti');
  await pidKaydiYaz(k.servis.kosularDizini, g.kosuId, { pid: 2_000_000_000, pgid: 2_000_000_000, baslangicMs: 1, hostPid: 1 });
  await bekle(async () => (await stat(join(kok, g.kosuId)).catch(() => null)) === null);
  await uyu(60);
  await expect(stat(join(kok, kayitsiz.kosuId))).resolves.toBeDefined();
});
