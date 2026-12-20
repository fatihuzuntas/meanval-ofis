// Üretim yarışı: kapat() sürmekte olan yoklamayı ve zamanlayıcı reddini güvenle sonlandırır (dalga 10).
import { expect, it, vi } from 'vitest';
import { SurecYoneticisi } from '../../src/calistir/yonetici.js';
import type { KomutCalistirici, KomutCiktisi } from '../../src/surec/gozlem.js';
import { dbKur } from './yardimci.js';

function kur(ikinci: () => Promise<KomutCiktisi>, log?: (satir: string) => void) {
  const db = dbKur();
  db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
    VALUES ('p1', 'kukla', 'dev', 2147480, 2147480, 1, NULL, '/yok/log', 'hazir', 1)`);
  let n = 0;
  // İlk ps (sahiplen) okunamaz → "bilinmiyor"; sonraki çağrı testin denetiminde.
  const calistir: KomutCalistirici = async () => (++n === 1 ? { kod: 1, cikti: '' } : ikinci());
  const yonetici = new SurecYoneticisi({
    db, veriDizini: '/yok', yokla: async () => false, calistir, ...(log ? { log } : {}),
  });
  return { db, yonetici };
}

it('yoklama ortasında kapat + DB kapanışı: yoklama reddedilmez, DB okunmaz', async () => {
  const ps = Promise.withResolvers<KomutCiktisi>();
  const { db, yonetici } = kur(() => ps.promise);
  await yonetici.sahiplen();
  const suren = yonetici.yokla('p1');
  yonetici.kapat();
  db.kapat();
  ps.resolve({ kod: 0, cikti: '' }); // boş tablo → "bos" dalı (eskiden kapalı DB'den okurdu)
  await expect(suren).resolves.toBeNull();
});

it('zamanlayıcıdaki yoklamanın reddi yakalanır ve loglanır', async () => {
  const log = vi.fn();
  const { db, yonetici } = kur(() => Promise.reject(new Error('ps çalışmadı')), log);
  await yonetici.sahiplen(); // planla(0) → zamanlayıcı yoklaması
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith('çalıştır yoklaması başarısız'));
  yonetici.kapat();
  db.kapat();
});

it('zamanlayıcı yoklaması geçici hata verirse yeni yoklama planlanır, durum güncellenmeye devam eder', async () => {
  const lstart = 'Sun Nov 22 10:00:00 2026';
  const db = dbKur();
  db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
    VALUES ('p1', 'kukla', 'dev', 2147480, 2147480, ?, NULL, '/yok/log', 'hazir', 1)`, Date.parse(lstart));
  let ps = 0;
  // ps: 1. sahiplen (bizim), 2. zamanlayıcı yoklaması geçici hata, sonrakiler yine bizim.
  const calistir: KomutCalistirici = async (dosya) => {
    if (dosya !== '/bin/ps') return { kod: 0, cikti: '' };
    if (++ps === 2) throw new Error('geçici okuma hatası');
    return { kod: 0, cikti: `2147480 2147480 ${lstart}\n` };
  };
  const log = vi.fn();
  const yonetici = new SurecYoneticisi({
    db, veriDizini: '/yok', yokla: async () => false, calistir, log, araliklar: { hazirlik: 20, saglik: 60_000 },
  });
  try {
    await yonetici.sahiplen();
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith('çalıştır yoklaması başarısız'));
    await vi.waitFor(() => expect(yonetici.durum('p1')?.durum).toBe('saglikli'), { timeout: 2_000 });
    expect(ps).toBeGreaterThanOrEqual(3);
  } finally {
    yonetici.kapat();
    db.kapat();
  }
});
