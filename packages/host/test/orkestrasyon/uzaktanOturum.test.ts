import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { redact } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { GorevDeposu } from '../../src/orkestrasyon/depo.js';
import { uzaktanOturumDeposuKur, uzaktanOturumMetoduKaydet } from '../../src/orkestrasyon/uzaktanOturum.js';
import { testDb } from './yardimci.js';

const URL = 'https://claude.ai/code/session_123';
let db: ReturnType<typeof testDb>;
let kayit: boolean;
let depo: ReturnType<typeof uzaktanOturumDeposuKur>;

beforeEach(() => {
  db = testDb();
  kayit = false;
  const gorevler = new GorevDeposu(db);
  gorevler.gorevEkle('gorev', 'İş', 'calisan', 0);
  gorevler.adimEkle('adim', 'gorev', 'calisan', null, 'İş');
  gorevler.kosuEkle({
    id: 'kosu', adimId: 'adim', deneme: 1, saglayici: 'claude', hesapId: 'hesap', model: 'sonnet', cwd: '/tmp',
    configHash: 'profil', yetenekProfili: '{}', kurumId: null, oturumId: null,
  });
  depo = uzaktanOturumDeposuKur({ db, kayitModuAcik: () => kayit });
});
afterEach(() => { if (db.acik) db.kapat(); });

describe('uzaktan oturum deposu', () => {
  it('koşuları ayırır, adresi değiştirir ve null ile siler', () => {
    expect(depo.oku('kosu')).toEqual({ url: null });
    depo.yaz('kosu', URL);
    depo.yaz('baska', 'https://claude.ai/code/baska');
    expect(depo.oku('kosu')).toEqual({ url: URL });
    expect(depo.oku('baska')).toEqual({ url: null });
    depo.yaz('kosu', URL + '/yeni');
    expect(depo.oku('kosu')).toEqual({ url: URL + '/yeni' });
    depo.yaz('kosu', null);
    expect(depo.oku('kosu')).toEqual({ url: null });
  });

  it('kayıt modunda adresi gizler', () => {
    depo.yaz('kosu', URL);
    kayit = true;
    expect(depo.oku('kosu')).toEqual({ url: null });
    kayit = false;
    expect(depo.oku('kosu')).toEqual({ url: URL });
  });

  it.each(['ozel', 'finans'])('%s hassasiyetinde adresi gizler', hassasiyet => {
    depo.yaz('kosu', URL);
    db.run('UPDATE task SET sensitivity = ? WHERE id = ?', hassasiyet, 'gorev');
    expect(depo.oku('kosu')).toEqual({ url: null });
  });

  it('redaksiyonun değiştirdiği adresi gizler', () => {
    const adres = `${URL}?token=sk-ant-${'a'.repeat(40)}`;
    expect(redact(adres)).not.toBe(adres);
    depo.yaz('kosu', adres);
    expect(depo.oku('kosu')).toEqual({ url: null });
  });

  it('DB hatasında adresi gizler', () => {
    depo.yaz('kosu', URL);
    db.kapat();
    expect(depo.oku('kosu')).toEqual({ url: null });
  });

  it('RPC işleyicisi yalnız UI için kaydedilir ve parametreleri doğrular', async () => {
    const sunucu = new IpcSunucusu({ soketYolu: '/tmp/kullanilmaz.sock', kayitModu: new KayitModu(), hostVersion: '1' });
    const casus = vi.spyOn(sunucu, 'metotKaydet');
    uzaktanOturumMetoduKaydet(sunucu, depo);
    const kayitli = casus.mock.calls[0];
    expect(kayitli?.[0]).toBe('gorev.uzaktanAdres');
    expect(kayitli?.[2]).toEqual({ roller: ['ui'] });
    if (!kayitli) throw new Error('Metot kaydedilmedi');
    const baglam: IstekBaglami = {
      rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
      yanittanSonra: () => undefined, cerceveGonder: () => true,
    };
    depo.yaz('kosu', URL);
    await expect(kayitli[1]({ kosuId: 'kosu' }, baglam)).resolves.toEqual({ url: URL });
    await expect(kayitli[1]({ kosuId: '', ek: true }, baglam)).rejects.toMatchObject({ kod: 'gecersiz_istek' });
  });
});
