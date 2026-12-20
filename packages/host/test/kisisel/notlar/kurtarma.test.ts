import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dbAc } from '../../../src/db.js';
import { notGorevKoprusuKur } from '../../../src/kisisel/notlar/gorevKoprusu.js';
import { notBildirimleriKur } from '../../../src/kisisel/notlar/bildirim.js';
import { notlarServisiKur } from '../../../src/kisisel/notlar/servis.js';
import type { MacSonucDinleyici } from '../../../src/bildirim/macKanali.js';
import { kasaKur } from './kurulum.js';

const SIMDI = Date.UTC(2026, 10, 22, 9, 0);
let kasa: ReturnType<typeof kasaKur>;

beforeEach(() => { kasa = kasaKur(':memory:'); });
afterEach(() => kasa.db.kapat());

const notlar = (ek: Partial<Parameters<typeof notlarServisiKur>[0]> = {}) => notlarServisiKur({
  kasa: () => kasa, ayar: () => ({ etkin: true }), simdi: () => SIMDI, ...ek,
});
const yeni = { tur: 'yapilacak', sinif: 'ozel', baslik: 'Not başlığı', vade: '2026-11-22', vadeSaati: '12:00' } as const;

it('açılışta görev yazılmış atamayı bağlar, görev yazılmamış atamayı serbest bırakır', async () => {
  const db = dbAc(':memory:');
  try {
    db.exec('CREATE TABLE task(id TEXT PRIMARY KEY)');
    const olustur = vi.fn<Parameters<typeof notGorevKoprusuKur>[1]>(async (_girdi, ek) => {
      const gorevId = 'onceki-gorev';
      db.tx(() => {
        db.run('INSERT INTO task(id) VALUES (?)', gorevId);
        ek?.txIcinde?.(gorevId);
      });
      return { gorevId, kosuId: 'kosu', durum: 'kuyrukta' };
    });
    const kopru = notGorevKoprusuKur(db, olustur);
    const servis = notlar();
    const ilk = servis.kaydet(yeni);
    const ikinci = servis.kaydet(yeni);
    const talep = randomUUID();
    kasa.db.run('UPDATE personal_item SET task_id = ? WHERE id = ?', `ata:${talep}`, ilk.id);
    kasa.db.run('UPDATE personal_item SET task_id = ? WHERE id = ?', `ata:${randomUUID()}`, ikinci.id);
    await kopru.gorevOlustur({ calisanId: 'c1', prompt: yeni.baslik, sensitivity: 'ozel' }, talep);
    const acilan = notGorevKoprusuKur(db, olustur);
    const kurtarilan = notlar({ ...acilan, gorevOlustur: () => acilan.gorevOlustur });
    const p = { id: ilk.id, calisanId: 'c1' };
    const { onizlemeHash } = kurtarilan.ataOnizle(p);
    await expect(kurtarilan.ata({ ...p, onizlemeHash })).resolves.toMatchObject({ gorevId: 'onceki-gorev', tekrar: true });
    expect(olustur).toHaveBeenCalledTimes(1);
    expect(kurtarilan.liste().ogeler.find(o => o.id === ikinci.id)).toMatchObject({ atandi: false, atanabilir: true });
  } finally {
    db.kapat();
  }
});

it('Mac izninde özel başlığı ve nötr sağlık metnini iletir, kayıt modunda durur', () => {
  const servis = notlar();
  servis.kaydet(yeni);
  servis.kaydet({ ...yeni, sinif: 'saglik', baslik: 'Sağlık kanaryası' });
  let izin = false;
  let kayit = false;
  let dinleyici: MacSonucDinleyici | undefined;
  const notuGonder = vi.fn<(yuk: { outboxId: string; metin: string }, son: number) => 'iletildi'>(() => 'iletildi');
  const mac = notBildirimleriKur({ kasa: () => kasa, servis, kayitModu: () => kayit, politikaIzinli: () => izin,
    notuGonder, mac: { bagliMi: true, sonucDinle: fn => { dinleyici = fn; return () => undefined; } } });
  mac.tik(SIMDI);
  expect(notuGonder).not.toHaveBeenCalled();
  izin = true;
  kayit = true;
  mac.tik(SIMDI);
  expect(notuGonder).not.toHaveBeenCalled();
  kayit = false;
  mac.tik(SIMDI);
  expect(notuGonder.mock.calls.map(([yuk]) => yuk.metin).sort()).toEqual(['Hatırlatma', 'Not başlığı']);
  for (const [yuk] of notuGonder.mock.calls) dinleyici?.(yuk.outboxId, { gosterildi: true });
  mac.tik(SIMDI);
  expect(notuGonder).toHaveBeenCalledTimes(2);
  mac.kapat();
});
