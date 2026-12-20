import { DefterListeSonucuSemasi, type Metod } from '@ofis/contracts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defterKur } from '../../src/baslat/defter.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Db } from '../../src/db.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { AYAR, dbKur, gorevEkle } from './ortak.js';

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'defter-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const servis = defterKur({ sunucu, db, etkin: () => AYAR, ofisYamlYolu: '/tmp/ofis.yaml', saat: () => 5 });
  vi.spyOn(servis, 'liste');
  const cagir = async (method: Metod, params: unknown): Promise<unknown> => {
    const c = kayit.mock.calls.find(([ad]) => ad === method);
    const secenek: MetotSecenekleri | undefined = c?.[2];
    if (!c || !secenek?.sonuc) throw new Error('RPC kayıtlı değil');
    return secenek.sonuc.sema.parse(await c[1](params, baglam));
  };
  return { cagir, kayit, servis };
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  throw new Error('hata beklendi');
}

describe('defter RPC', () => {
  it('üç metodu yalnız ui rolüyle ve sonuç sözleşmesiyle kaydeder; liste ad içerir', () => {
    const { kayit } = kur();
    expect(kayit.mock.calls.map(([ad, , s]) => [ad, s?.roller, s?.sonuc?.adIcermez])).toEqual([
      ['defter.liste', ['ui'], false], ['defter.kaydet', ['ui'], true], ['defter.sil', ['ui'], true],
    ]);
  });

  it('kaydet → liste → sil; revizyon çakışması ve şema dışı girdi tipli hata', async () => {
    const { cagir } = kur();
    const girdi = { tur: 'odeme', tutar: 1500, paraBirimi: 'TRY' };
    const yeni = await cagir('defter.kaydet', { projeId: 'lig', zaman: 10, baslik: 'Ödeme', girdi }) as { id: string; revizyon: number };
    expect(yeni.revizyon).toBe(1);
    const liste = DefterListeSonucuSemasi.parse(await cagir('defter.liste', { projeId: 'lig' }));
    expect(liste.satirlar.find((s) => s.id === yeni.id)).toMatchObject({ kaynak: 'elle', baslik: 'Ödeme', revizyon: 1 });
    await cagir('defter.kaydet', { id: yeni.id, revizyon: 1, projeId: 'lig', zaman: 11, baslik: 'Ödeme 2', girdi });
    expect(await hataKodu(cagir('defter.kaydet', { id: yeni.id, revizyon: 1, projeId: 'lig', zaman: 12, baslik: 'x', girdi })))
      .toBe('revizyon_degisti');
    expect(await hataKodu(cagir('defter.kaydet', { id: yeni.id, projeId: 'lig', zaman: 12, baslik: 'x', girdi })))
      .toBe('gecersiz_istek');
    expect(await hataKodu(cagir('defter.kaydet', { projeId: 'lig', zaman: 1, baslik: 'x', girdi: { tur: 'baska' } })))
      .toBe('gecersiz_istek');
    expect(await hataKodu(cagir('defter.liste', { projeId: 'yok' }))).toBe('proje_yok');
    expect(await cagir('defter.sil', { id: yeni.id })).toEqual({ id: yeni.id, silindi: true });
  });

  it('kayıt modunda liste gizli ve boş döner (servis çağrılmaz), yazımlar reddedilir', async () => {
    gorevEkle(db, { id: 't1', zaman: 1, prompt: 'Müşteri adı içeren iş' });
    const { cagir, servis } = kur(new KayitModu({ baslangicAcik: true }));
    expect(await cagir('defter.liste', { projeId: 'lig' })).toEqual({ gizli: true, satirlar: [], panel: null, sonraki: null });
    expect(servis.liste).not.toHaveBeenCalled();
    expect(await hataKodu(cagir('defter.kaydet', { projeId: 'lig', zaman: 1, baslik: 'x', girdi: { tur: 'not', metin: '' } })))
      .toBe('kayit_modu');
    expect(await hataKodu(cagir('defter.sil', { id: crypto.randomUUID() }))).toBe('kayit_modu');
  });

  it('liste beklerken kayıt modu açılırsa satırlar gitmez', async () => {
    gorevEkle(db, { id: 't1', zaman: 1 });
    const mod = new KayitModu();
    const { cagir, servis } = kur(mod);
    vi.mocked(servis.liste).mockImplementationOnce(async () => {
      mod.ayarla(true);
      return { gizli: false, satirlar: [], panel: { panelId: 'pano1', uygulama: 'lig-web' }, sonraki: null };
    });
    expect(await cagir('defter.liste', { projeId: 'lig' })).toEqual({ gizli: true, satirlar: [], panel: null, sonraki: null });
  });
});
