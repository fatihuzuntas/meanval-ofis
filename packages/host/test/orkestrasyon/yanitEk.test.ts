// Bitmiş göreve görselli yanıt (`gorev.yanitla.ekler`): ekler göreve sıradan bağlanır, görev `ozel` olur ve
// devam koşusunun sabit profili yalnız yeni görselleri taşır; kota reddinde ve komutla ek bağlanmaz.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { profilOku } from '../../src/orkestrasyon/profil.js';
import { png } from '../ekler/yardimci.js';
import { bekle, durum, geciciDizin, kayit, kur, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true });
});

const bitti = (maliyet = 0): SahteSenaryo => ({
  oturumId: 'o1', olaylar: [{ type: 'started' }, { type: 'done', rapor: 'soru?' }],
  ...(maliyet > 0 ? { sonuc: { kullanim: { in: 1, out: 1, costUsd: maliyet } } } : {}),
});

async function bitmisGorev(claude: SahteAdaptor): Promise<{ gorevId: string; kosuId: string }> {
  k = await kur(dizin, kayit(claude));
  await k.servis.baslat();
  const s = await k.servis.olustur({ calisanId: 'yazar', prompt: 'iş' });
  await bekle(() => durum(k!.db, s.kosuId) === 'bitti');
  return s;
}

async function yukle(...ids: string[]): Promise<void> {
  for (const ekId of ids) await k!.servis.ekler.yukle({ ekId, sira: 0, toplam: 1, b64: png().toString('base64') });
}

const ekSatiri = (id: string) => k!.db.get<{ task_id: string | null; position: number | null }>(
  'SELECT task_id, position FROM task_attachment WHERE id = ?', id);
const hassasiyet = (gorevId: string) => k!.db.get<{ sensitivity: string }>('SELECT sensitivity FROM task WHERE id = ?', gorevId)?.sensitivity;
const kosuSayisi = () => k!.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM run')?.n;

describe('gorev.yanitla ekleri', () => {
  it('ekli yanıt: profil yalnız yeni yolu taşır, görev ozel olur, sıra sürer', async () => {
    const claude = new SahteAdaptor('claude', () => bitti());
    const s = await bitmisGorev(claude);
    expect(hassasiyet(s.gorevId)).toBe('is');
    const kosular = join(dizin, 'veri', 'kosular');

    await yukle('e1');
    const y1 = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'şuna bak', ekler: ['e1'] });
    await bekle(() => durum(k!.db, y1.kosuId) === 'bitti');
    const yol1 = join(dizin, 'veri-ekler', 'gorev', s.gorevId, '1-');
    const p1 = await profilOku(kosular, y1.kosuId);
    expect(p1?.ekler).toHaveLength(1);
    expect(p1?.ekler?.[0]?.startsWith(yol1)).toBe(true);
    expect(claude.tanimlar[1]?.ekler).toEqual(p1?.ekler);
    expect(hassasiyet(s.gorevId)).toBe('ozel');
    expect(ekSatiri('e1')).toEqual({ task_id: s.gorevId, position: 1 });

    await yukle('e2', 'e3');
    const y2 = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'bunlar da', ekler: ['e2', 'e3'] });
    await bekle(() => durum(k!.db, y2.kosuId) === 'bitti');
    const p2 = await profilOku(kosular, y2.kosuId);
    expect(p2?.ekler).toHaveLength(2);
    expect(p2?.ekler).not.toContain(p1?.ekler?.[0]);
    expect(p2?.ekler?.map(y => y.split('/').at(-1)?.[0])).toEqual(['2', '3']);
    expect([ekSatiri('e2')?.position, ekSatiri('e3')?.position]).toEqual([2, 3]);
    expect(k!.servis.ekler.gorevYollari(s.gorevId)).toHaveLength(3);

    // Sonraki eksiz yanıt önceki görselleri yeniden listelemez; Claude ek dizinine erişimi korur.
    const y3 = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'teşekkürler' });
    await bekle(() => durum(k!.db, y3.kosuId) === 'bitti');
    const p3 = await profilOku(kosular, y3.kosuId);
    expect(p3?.ekler).toBeUndefined();
    expect(p3?.ekDizinler).toContain(join(dizin, 'veri-ekler', 'gorev', s.gorevId));
    expect(claude.tanimlar[3]?.ekler).toBeUndefined();
    expect(claude.tanimlar[3]?.prompt).not.toContain('Ekli görseller');
    // Ajana verilen ek yolu ve dizini veri dizinine (token, DB, kasa) işaret etmez; kök ya da `gorev` verilmez.
    for (const t of claude.tanimlar) {
      expect([...t.ekDizinler, ...(t.ekler ?? []), t.prompt].join('\n')).not.toContain(`${join(dizin, 'veri')}/`);
      expect(t.ekDizinler).not.toContain(join(dizin, 'veri-ekler'));
      expect(t.ekDizinler).not.toContain(join(dizin, 'veri-ekler', 'gorev'));
    }
  });

  it('kota kapısı reddinde ek bağlanmaz; görev is kalır', async () => {
    const s = await bitmisGorev(new SahteAdaptor('claude', () => bitti(25)));
    await yukle('e1');
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'bak', ekler: ['e1'] })).rejects.toMatchObject({ kod: 'gunluk_tavan' });
    expect(ekSatiri('e1')).toEqual({ task_id: null, position: null });
    expect(hassasiyet(s.gorevId)).toBe('is');
    expect(kosuSayisi()).toBe(1);
  });

  it('slash komutuyla ek reddedilir; eksiz yanıt eski davranışla gider', async () => {
    const claude = new SahteAdaptor('claude', () => bitti());
    const s = await bitmisGorev(claude);
    await yukle('e1');
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: '/compact', ekler: ['e1'] })).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    expect(ekSatiri('e1')?.task_id).toBeNull();
    expect(kosuSayisi()).toBe(1);

    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'devam' });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect((await profilOku(join(dizin, 'veri', 'kosular'), y.kosuId))?.ekler).toBeUndefined();
    expect(claude.tanimlar[1]?.ekler).toBeUndefined();
    expect(hassasiyet(s.gorevId)).toBe('is');
  });

  it('devam koşusu açılamazsa ek bağı ve ozel yükselişi geri alınır; aynı ekle yeniden denenebilir', async () => {
    const s = await bitmisGorev(new SahteAdaptor('claude', () => bitti()));
    await yukle('e1');
    const profil = join(dizin, 'veri', 'kosular', s.kosuId, 'profil.json');
    const yedek = await readFile(profil);
    await rm(profil);
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'bak', ekler: ['e1'] })).rejects.toMatchObject({ kod: 'devam_edilemez' });
    expect(ekSatiri('e1')).toEqual({ task_id: null, position: null });
    expect(hassasiyet(s.gorevId)).toBe('is');
    expect(kosuSayisi()).toBe(1);
    await writeFile(profil, yedek, { mode: 0o600 });
    const y = await k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'bak', ekler: ['e1'] });
    await bekle(() => durum(k!.db, y.kosuId) === 'bitti');
    expect(ekSatiri('e1')).toEqual({ task_id: s.gorevId, position: 1 });
  });

  it('yüklenmemiş ek kimliği kapıda reddedilir; koşu açılmaz', async () => {
    const s = await bitmisGorev(new SahteAdaptor('claude', () => bitti()));
    await expect(k!.servis.yanitla({ gorevId: s.gorevId, mesaj: 'bak', ekler: ['yok'] })).rejects.toMatchObject({ kod: 'ek_hazir_degil' });
    expect(kosuSayisi()).toBe(1);
  });
});
