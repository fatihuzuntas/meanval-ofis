// Bitmiş göreve yanıt (`gorev.yanitla`): aynı oturum, kullanıcının mesajı prompt'a ve rapora girer; sürende,
// oturumsuzda ve bilinmeyen görevde reddedilir (finans: kisisel/mkBaglanti.test.ts).
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { profilYaz } from '../../src/orkestrasyon/profil.js';
import { devamYanitiYaz, yanitOku, yanitPromptu, yanitYaz, YANIT_DOSYASI } from '../../src/orkestrasyon/yanit.js';
import { bekle, durum, geciciDizin, kayit, kur, SAHTE_SIR, SahteAdaptor, SIR_DESENI, type Kurulum } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const yanitli = (rapor: string, oturumId: string | undefined = 'oturum-1') => () => ({
  ...(oturumId === undefined ? {} : { oturumId }),
  olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor }],
});

describe('gorev.yanitla', () => {
  it('bitmiş görevde mesaj aynı oturuma gider; görev yeniden sürer, biter ve rapora yanıt yazılır', async () => {
    let n = 0;
    const claude = new SahteAdaptor('claude', () => yanitli(n++ === 0 ? 'Hangi seçenek? 1 mi 2 mi?' : 'Seçenek 1 uygulandı.')());
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'Kayıt akışı ekle', effort: 'xhigh' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');

    const y = await k.servis.yanitla({ gorevId: s.gorevId, mesaj: '  1. seçenekle devam et  ' });
    expect(y).toMatchObject({ gorevId: s.gorevId, oncekiKosuId: s.kosuId });
    const kosular = join(dizin, 'veri', 'kosular');
    expect(await yanitOku(kosular, y.kosuId)).toBe('1. seçenekle devam et');
    expect((await stat(join(kosular, y.kosuId, YANIT_DOSYASI))).mode & 0o777).toBe(0o600);
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');

    expect(claude.tanimlar[1]).toMatchObject({ prompt: yanitPromptu('1. seçenekle devam et'), resumeSessionId: 'oturum-1', effort: 'xhigh' });
    expect(k.db.get('SELECT attempt, session_id FROM run WHERE id = ?', y.kosuId)).toEqual({ attempt: 2, session_id: 'oturum-1' });
    expect(k.db.get('SELECT status FROM task WHERE id = ?', s.gorevId)).toEqual({ status: 'bitti' });
    const rapor = await readFile(join(dizin, 'veri', 'ciktilar', s.gorevId, 'rapor.md'), 'utf8');
    expect(rapor.indexOf('Hangi seçenek?')).toBeLessThan(rapor.indexOf("### Kullanıcının yanıtı"));
    expect(rapor).toContain('> 1. seçenekle devam et');
    expect(rapor.indexOf("### Kullanıcının yanıtı")).toBeLessThan(rapor.indexOf('Seçenek 1 uygulandı.'));
  });

  it('yanıttaki token deseni diske ve sağlayıcıya maskelenerek gider; Terminal’e bırakılan koşuya yanıt verilmez', async () => {
    const claude = new SahteAdaptor('claude', yanitli('soru?'));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    const y = await k.servis.yanitla({ gorevId: s.gorevId, mesaj: `şu anahtarla dene ${SAHTE_SIR}` });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(await yanitOku(join(dizin, 'veri', 'kosular'), y.kosuId)).not.toMatch(SIR_DESENI);
    expect(claude.tanimlar[1]?.prompt).not.toMatch(SIR_DESENI);
    k.db.run("UPDATE run SET status = 'external' WHERE id = ?", y.kosuId);
    await expect(k.servis.yanitla({ gorevId: s.gorevId, mesaj: 'devam' })).rejects.toMatchObject({
      kod: 'devam_edilemez', message: "Konuşma Terminal'de sürdürüldü; yeni iş olarak gönder",
    });
  });

  it('hiç başlamamış yanıt koşusunun mesajı sonraki mesajsız devama taşınır; başlamışınki taşınmaz', async () => {
    const kosular = join(dizin, 'kosular');
    for (const id of ['r1', 'r2', 'r3', 'r4']) await profilYaz(kosular, id, {} as never);
    await yanitYaz(kosular, 'r1', '1. seçenek');
    expect(await devamYanitiYaz(kosular, { id: 'r1', started_at: null }, 'r2')).toBe(true);
    expect(await yanitOku(kosular, 'r2')).toBe('1. seçenek');
    expect(await devamYanitiYaz(kosular, { id: 'r2', started_at: 5 }, 'r3')).toBe(false);
    expect(await yanitOku(kosular, 'r3')).toBeNull();
    expect(await devamYanitiYaz(kosular, { id: 'r3', started_at: 5 }, 'r4', 'yeni')).toBe(true);
    expect(await yanitOku(kosular, 'r4')).toBe('yeni');
  });

  it('kaldığı yerden devam (mesajsız) hâlâ sabit devam prompt’unu kullanır', async () => {
    const claude = new SahteAdaptor('claude', yanitli('tamam'));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    expect(await yanitOku(join(dizin, 'veri', 'kosular'), s.kosuId)).toBeNull();
  });

  it('süren görev, oturumsuz koşu ve bilinmeyen görev reddedilir; yeni koşu açılmaz', async () => {
    // Oturum kimliği bildirmeyen yavaş koşu: önce "sürüyor", bitince "sürdürülemez".
    const claude = new SahteAdaptor('claude', () => ({ olaylar: [{ type: 'started' as const }, { type: 'done' as const, rapor: 'x' }], araMs: 150 }));
    k = await kur(dizin, kayit(claude));
    await k.servis.baslat();
    const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş' });
    await bekle(() => durum(k!.db, s.kosuId) === 'calisiyor');
    await expect(k.servis.yanitla({ gorevId: s.gorevId, mesaj: 'devam' })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
    await expect(k.servis.yanitla({ gorevId: s.gorevId, mesaj: 'devam' })).rejects.toMatchObject({
      kod: 'devam_edilemez', message: 'Bu görevin konuşması sürdürülemez; yeni iş olarak gönder',
    });
    await expect(k.servis.yanitla({ gorevId: 'yok-boyle-gorev', mesaj: 'devam' })).rejects.toMatchObject({ kod: 'gorev_yok' });
    expect(k.db.get('SELECT COUNT(*) AS n FROM run')).toEqual({ n: 1 });
  });
});
