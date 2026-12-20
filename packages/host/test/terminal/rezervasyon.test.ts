// SDK ↔ PTY ↔ onaylı eylem tek rezervasyon (astra-4): motorun seçip DB'de hâlâ `kuyrukta` tuttuğu koşu terminal
// yuvasına görünür; onaylı eylemin tuttuğu depoda terminal açılmaz, terminalin tuttuğu depoda eylem yürümez.
import { realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { TERMINAL_HATA_KODLARI as K } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { OneriServisi } from '../../src/kalkan/oneri.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { terminalYuvalari, type TerminalYuvasi } from '../../src/terminal/yuva.js';
import { durum, geciciDizin, kayit, kur, SahteAdaptor, testDb, type Kurulum } from '../orkestrasyon/yardimci.js';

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

const yuva = (cwd: string, ek: Partial<TerminalYuvasi> = {}): TerminalYuvasi => ({
  termId: randomUUID(), sessionId: randomUUID(), cwd, hesapId: 'claude-ana', tarayici: false, ...ek,
});

function hata(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return null;
}

describe('SDK seçimi ve terminal yuvası', () => {
  it('motor aynı tick\'te seçtiği (DB\'de hâlâ kuyrukta) koşunun deposunu terminale vermez', async () => {
    const dizin = await geciciDizin();
    dizinler.push(dizin);
    const k = await kur(dizin, kayit(new SahteAdaptor('codex', () => ({ olaylar: [{ type: 'started' }], asili: true }))));
    kurulumlar.push(k);
    const g = await k.servis.olustur({ calisanId: 'kukla', prompt: 'yaz' });
    const cwd = realpathSync(join(dizin, 'proje'));
    await k.servis.baslat();
    // Pompala seçti, #yurut profil okumasında: DB satırı henüz kuyrukta, SDK anlık görüntüsü (DB) boş.
    expect(durum(k.db, g.kosuId)).toBe('kuyrukta');
    expect(hata(() => terminalYuvalari(k.db).al(yuva(cwd), []))).toMatchObject({ kod: K.oturumMesgul });
    // Başka klasördeki terminal etkilenmez.
    const birak = terminalYuvalari(k.db).al(yuva(join(dizin, 'baska')), []);
    birak();
  });

  it('terminal depoyu tutarken motor aynı depodaki koşuyu seçmez; bırakınca başlar', async () => {
    const dizin = await geciciDizin();
    dizinler.push(dizin);
    const k = await kur(dizin, kayit(new SahteAdaptor('codex', () => ({ olaylar: [{ type: 'started' }], asili: true }))));
    kurulumlar.push(k);
    await k.servis.baslat();
    const birak = terminalYuvalari(k.db).al(yuva(realpathSync(join(dizin, 'proje'))), []);
    const g = await k.servis.olustur({ calisanId: 'kukla', prompt: 'yaz' });
    expect(durum(k.db, g.kosuId)).toBe('kuyrukta');
    birak();
    k.servis.pompala();
    await expect.poll(() => durum(k.db, g.kosuId)).toBe('calisiyor');
  });
});

describe('onaylı eylem ve terminal yuvası', () => {
  it('eylem sürerken terminal açılmaz; terminal açıkken eylem depo_mesgul', async () => {
    const dizin = await geciciDizin();
    dizinler.push(dizin);
    const db = testDb();
    const yazici = new OlayYazici(db);
    const proje = realpathSync(dizin);
    db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g1', 1, 'kullanici', '', '', 'bitti')");
    db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('a1', 'g1', 0, 'c1', '', 'bitti')");
    db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
      VALUES ('r1', 'a1', 1, 'claude', 'h1', ?, 'x', 'bitti')`, proje);
    const oneri = new OneriServisi({ db, yazici });
    try {
      await oneri.ekle('r1', [{ tur: 'komut', komut: 'true', neden: 'a' }, { tur: 'komut', komut: 'pwd', neden: 'b' }]);
      const [bir, iki] = db.all<{ id: string }>('SELECT id FROM proposal ORDER BY rowid');
      const yuvalar = terminalYuvalari(db);
      const birak = yuvalar.al(yuva(proje), []);
      expect(hata(() => oneri.yurut(bir!.id))).toMatchObject({ kod: 'depo_mesgul' });
      birak();
      const surer = oneri.yurut(bir!.id);
      expect(hata(() => yuvalar.al(yuva(proje), []))).toMatchObject({ kod: K.oturumMesgul });
      await expect(surer).resolves.toMatchObject({ durum: 'yurutuldu' });
      yuvalar.al(yuva(proje), [])();
      await expect(oneri.yurut(iki!.id)).resolves.toMatchObject({ durum: 'yurutuldu' });
    } finally {
      await oneri.kapat();
      yazici.kapat();
      db.kapat();
    }
  });
});
