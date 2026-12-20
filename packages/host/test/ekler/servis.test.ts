import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EK_DOSYA_BAYT, EK_PARCA_BAYT, type EkYukleParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EkServisi } from '../../src/ekler/servis.js';
import { geciciDizin, testDb } from '../orkestrasyon/yardimci.js';
import { png } from './yardimci.js';

const GUN = 24 * 60 * 60 * 1000;

let dizin: string;
let veriDizini: string;
let db: ReturnType<typeof testDb>;
let ekler: EkServisi;
let simdi: number;

beforeEach(async () => {
  dizin = await geciciDizin();
  // Görev ekleri veri dizininin kardeşine (`<veri>-ekler`) gider: veri alt dizin olmalı ki geçici kökte kalsın.
  veriDizini = join(dizin, 'veri');
  db = testDb();
  simdi = Date.now();
  ekler = new EkServisi(db, veriDizini, () => simdi);
});

afterEach(async () => {
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

function parca(ekId: string, veri: Buffer, sira = 0, toplam = 1): EkYukleParams {
  return { ekId, sira, toplam, b64: veri.toString('base64') };
}

function gelen(id: string): string {
  return join(veriDizini, 'ekler', 'gelen', id);
}

function gorevEkle(id: string): void {
  db.run("INSERT INTO task (id, created_at, source, prompt, target, status) VALUES (?, 1, 'kullanici', '', 'c', 'suruyor')", id);
}

describe('görsel yükleme ve bağlama', () => {
  it('yanlış sihirli baytları, SVG, yol kimliği ve fazla parça boyutunu reddeder', async () => {
    const sahte = Buffer.from(png());
    sahte[5] = 0;
    for (const veri of [sahte, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')]) {
      await expect(ekler.yukle(parca('sahte', veri))).rejects.toMatchObject({ kod: 'ek_bicimi' });
      await expect(stat(gelen('sahte'))).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await expect(ekler.yukle(parca('../kac', png()))).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    await expect(ekler.yukle(parca('buyuk', Buffer.alloc(EK_PARCA_BAYT + 1)))).rejects.toMatchObject({ kod: 'ek_boyutu' });
  });

  it('8 MiB ve 6 ek dahil sınırları uygular', async () => {
    const resim = png(EK_DOSYA_BAYT);
    const toplam = EK_DOSYA_BAYT / EK_PARCA_BAYT;
    for (let i = 0; i < toplam; i += 1) {
      const veri = resim.subarray(i * EK_PARCA_BAYT, (i + 1) * EK_PARCA_BAYT);
      await ekler.yukle(parca('sekiz', veri, i, toplam));
      if (i === toplam - 1) {
        await expect(ekler.yukle(parca('fazla', veri, i, toplam + 1))).rejects.toMatchObject({ kod: 'ek_boyutu' });
      } else {
        await ekler.yukle(parca('fazla', veri, i, toplam + 1));
      }
    }
    const ids = ['sekiz', 'bir', 'iki', 'uc', 'dort', 'bes', 'alti'];
    for (const id of ids.slice(1)) await ekler.yukle(parca(id, png()));
    const yaz = vi.fn();
    await expect(ekler.goreveBagla('g1', ids, yaz)).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    expect(yaz).not.toHaveBeenCalled();
    await ekler.goreveBagla('g1', ids.slice(0, 6), bag => db.tx(() => { gorevEkle('g1'); bag?.bagla(); }));
    expect(ekler.gorevYollari('g1')).toHaveLength(6);
  });

  it('açılışta 24 saati dolan bağlı olmayan tamamlanmış ve yarım yüklemeleri siler', async () => {
    await ekler.yukle(parca('eski', png()));
    await ekler.yukle(parca('yarim', png().subarray(0, 10), 0, 2));
    await ekler.yukle(parca('bagli', png()));
    await ekler.goreveBagla('g1', ['bagli'], bag => db.tx(() => { gorevEkle('g1'); bag?.bagla(); }));
    simdi += GUN - 1;
    await ekler.yukle(parca('taze', png()));
    const yeniden = new EkServisi(db, veriDizini, () => simdi + 1);
    await yeniden.baslat(() => false);
    for (const id of ['eski', 'yarim']) {
      await expect(stat(gelen(id))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(db.get('SELECT id FROM task_attachment WHERE id = ?', id)).toBeUndefined();
    }
    expect(await stat(gelen('taze'))).toBeDefined();
    expect(yeniden.gorevYollari('g1')).toHaveLength(1);
    expect(await stat(yeniden.gorevYollari('g1')[0] ?? '')).toBeDefined();
  });

  it('yenilenen parçayı bir kez kaydeder ve yarım yazımı yeniden başlatınca onarır', async () => {
    const resim = png();
    const ilk = parca('tekrar', resim.subarray(0, 20), 0, 2);
    await expect(ekler.yukle(parca('tekrar', resim.subarray(20), 1, 2))).rejects.toMatchObject({ kod: 'ek_sirasi' });
    expect(await Promise.all([ekler.yukle(ilk), ekler.yukle(ilk)])).toEqual([
      { ekId: 'tekrar', sonrakiSira: 1, tamamlandi: false },
      { ekId: 'tekrar', sonrakiSira: 1, tamamlandi: false },
    ]);
    await writeFile(gelen('tekrar'), Buffer.alloc(10), { flag: 'a' });
    const yeniden = new EkServisi(db, veriDizini);
    await yeniden.yukle(parca('tekrar', resim.subarray(20), 1, 2));
    expect(await readFile(gelen('tekrar'))).toEqual(resim);
  });

  it('görev işlemi geri alınırsa ek yeniden kullanılabilir ve eşzamanlı istekler eki paylaşmaz', async () => {
    await ekler.yukle(parca('tekrar', png()));
    await expect(ekler.goreveBagla('g1', ['tekrar'], bag => db.tx(() => {
      gorevEkle('g1');
      bag?.bagla();
      throw new Error('görev kaydı başarısız');
    }))).rejects.toThrow('görev kaydı başarısız');
    expect(ekler.gorevYollari('g1')).toEqual([]);
    const sonuclar = await Promise.allSettled(['g2', 'g3'].map(id =>
      ekler.goreveBagla(id, ['tekrar'], bag => db.tx(() => { gorevEkle(id); bag?.bagla(); })),
    ));
    expect(sonuclar.map(s => s.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(db.all('SELECT id FROM task')).toHaveLength(1);
  });
});

describe('var olan göreve ek (goreveEkle)', () => {
  async function ikiEkliGorev(): Promise<void> {
    for (const id of ['a', 'b']) await ekler.yukle(parca(id, png()));
    await ekler.goreveBagla('g1', ['a', 'b'], bag => db.tx(() => { gorevEkle('g1'); bag?.bagla(); }));
  }

  it('sıra mevcut eklerden sürer; dosya 0600, gelen kaynağı silinir', async () => {
    await ikiEkliGorev();
    const veri = png();
    await ekler.yukle(parca('c', veri));
    const sha = db.get<{ sha256: string }>('SELECT sha256 FROM task_attachment WHERE id = ?', 'c')?.sha256 ?? '';
    const yollar = await ekler.goreveEkle('g1', ['c'], async y => y);
    expect(yollar).toEqual([join(dizin, 'veri-ekler', 'gorev', 'g1', `3-${sha.slice(0, 8)}.png`)]);
    expect((await stat(yollar[0] ?? '')).mode & 0o777).toBe(0o600);
    await expect(stat(gelen('c'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(db.get('SELECT task_id, position FROM task_attachment WHERE id = ?', 'c')).toEqual({ task_id: 'g1', position: 3 });
    expect(ekler.gorevYollari('g1')).toHaveLength(3);
  });

  it('toplam 6 görseli aşan ek ek_siniri ile reddedilir; hiçbiri bağlanmaz', async () => {
    await ikiEkliGorev();
    const ids = ['c', 'd', 'e', 'f', 'h'];
    for (const id of ids) await ekler.yukle(parca(id, png()));
    await expect(ekler.goreveEkle('g1', ids, async y => y)).rejects.toMatchObject({ kod: 'ek_siniri' });
    expect(ekler.gorevYollari('g1')).toHaveLength(2);
    expect(await stat(gelen('c'))).toBeDefined();
    expect(await ekler.goreveEkle('g1', ids.slice(0, 4), async y => y)).toHaveLength(4);
  });

  it('devam hata atarsa bağ çözülür, ozel yükselişi geri alınır, kaynak gelen\'de kalır; yeniden denenebilir', async () => {
    await ikiEkliGorev();
    await ekler.yukle(parca('c', png()));
    const hassasiyet = () => db.get<{ s: string }>('SELECT sensitivity AS s FROM task WHERE id = ?', 'g1')?.s;
    let ara: string | undefined;
    await expect(ekler.goreveEkle('g1', ['c'], async (y) => {
      ara = hassasiyet();
      expect(await stat(y[0] ?? '')).toBeDefined();
      throw new Error('Koşu durumu değişti');
    })).rejects.toThrow('Koşu durumu değişti');
    expect(ara).toBe('ozel');
    expect(hassasiyet()).toBe('is');
    expect(db.get('SELECT task_id, position, filename FROM task_attachment WHERE id = ?', 'c')).toEqual({ task_id: null, position: null, filename: null });
    expect(ekler.gorevYollari('g1')).toHaveLength(2);
    expect(await stat(gelen('c'))).toBeDefined();
    expect(await ekler.goreveEkle('g1', ['c'], async y => y)).toHaveLength(1);
    expect(hassasiyet()).toBe('ozel');
  });

  it('birak bağsız eki ve dosyasını siler, bağlıya dokunmaz', async () => {
    await ikiEkliGorev();
    await ekler.yukle(parca('c', png()));
    ekler.birak(['c', 'a', 'yok']);
    expect(db.get('SELECT id FROM task_attachment WHERE id = ?', 'c')).toBeUndefined();
    await expect(stat(gelen('c'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(ekler.gorevYollari('g1')).toHaveLength(2);
  });

  it('süresi geçen bağsız ek yükleme sırasında da (saatte bir) silinir', async () => {
    await ekler.baslat(() => false);
    await ekler.yukle(parca('eski', png()));
    simdi += GUN + 1;
    await ekler.yukle(parca('yeni', png()));
    expect(db.get('SELECT id FROM task_attachment WHERE id = ?', 'eski')).toBeUndefined();
    await expect(stat(gelen('eski'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await stat(gelen('yeni'))).toBeDefined();
  });

  it('kayıt modunda reddedilir', async () => {
    await ikiEkliGorev();
    await ekler.yukle(parca('c', png()));
    await ekler.baslat(() => true);
    await expect(ekler.goreveEkle('g1', ['c'], async y => y)).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(db.get('SELECT task_id FROM task_attachment WHERE id = ?', 'c')).toEqual({ task_id: null });
  });
});

describe('gömülü terminale görsel (terminaleBagla)', () => {
  it('0600 dosyayı terminal dizinine uzantılı adla bağlar, gelen kaydını siler; kayıt modunda reddeder', async () => {
    await ekler.yukle(parca('t1', png()));
    const hedef = join(dizin, 'kosular', 'term', 'ekler');
    const yol = await ekler.terminaleBagla('t1', hedef);
    expect(yol).toMatch(new RegExp(`^${hedef.replaceAll('/', '\\/')}/1-[0-9a-f]{8}\\.png$`));
    expect((await stat(yol)).mode & 0o777).toBe(0o600);
    expect((await stat(hedef)).mode & 0o777).toBe(0o700);
    await expect(stat(gelen('t1'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(db.get('SELECT id FROM task_attachment WHERE id = ?', 't1')).toBeUndefined();
    await ekler.yukle(parca('t2', png()));
    expect(await ekler.terminaleBagla('t2', hedef)).toMatch(/\/2-[0-9a-f]{8}\.png$/);
    await expect(ekler.terminaleBagla('yok', hedef)).rejects.toMatchObject({ kod: 'ek_hazir_degil' });
    await ekler.yukle(parca('t3', png()));
    await ekler.baslat(() => true);
    await expect(ekler.terminaleBagla('t3', hedef)).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(await stat(gelen('t3'))).toBeDefined();
  });
  it('silinen ekten sonra aynı görsel çakışmadan bağlanır; bağlanamayan yükleme ek_gecersiz ile bırakılır', async () => {
    const hedef = join(dizin, 'terminal-ek');
    for (const id of ['s1', 's2']) {
      await ekler.yukle(parca(id, png()));
      await ekler.terminaleBagla(id, hedef);
    }
    const [ilk] = (await readdir(hedef)).filter(ad => ad.startsWith('1-'));
    await rm(join(hedef, ilk!));
    await ekler.yukle(parca('s3', png()));
    expect(await ekler.terminaleBagla('s3', hedef)).toMatch(/\/3-[0-9a-f]{8}\.png$/);
    const dosya = join(dizin, 'dosya-hedef');
    await writeFile(dosya, 'x');
    await ekler.yukle(parca('s4', png()));
    await expect(ekler.terminaleBagla('s4', dosya)).rejects.toMatchObject({ kod: 'ek_gecersiz' });
    await expect(stat(gelen('s4'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
