import { describe, expect, it } from 'vitest';
import { HIZ_BEKLEME_MS } from '../../src/finansCalisani/hiz.js';
import type { FaturaKapisi } from '../../src/finansCalisani/tipler.js';
import { FinansYazici, KOSU_YAZIM_TAVANI, type YazimKapsami } from '../../src/finansCalisani/yazim.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { kartEkle, M1, odemeEkle, sahteDefter, type SahteDefter } from './ortak.js';

const girdi = { eylem: 'showcase_erteleme' as const, bitis: '2027-01-01', gerekce: 'Kullanıcı erteledi' };
const M2 = '22222222-2222-4222-8222-222222222222';
const kendi: YazimKapsami = { musteriId: M1, hedefMusteri: M1 };
const sec = { girdi, kapsam: kendi };

function faturaKur(d: SahteDefter, isaretler: Map<string, boolean>, silinen: string[]): void {
  d.s.fatura = (): FaturaKapisi => ({
    hazirMi: () => true,
    kuyruk: () => { throw new Error('x'); },
    kartAc: (id) => { isaretler.set(id, true); return { oneriId: kartEkle(d.db, 'fatura_taslagi') }; },
    depo: {
      gerekliIsaretler: () => isaretler,
      gerekliYaz: (id, g) => { if (g === null) isaretler.delete(id); else isaretler.set(id, g); return null; },
      elleSil: (id) => { silinen.push(id); },
    },
  });
}

describe('FinansYazici', () => {
  it('doğrudan yazımda önizler, onay satırını koşu ve görevle damgalar, uygular', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu(), d.kuyruk());
    const id = kartEkle(d.db, 'yillik_ucret_ihlali');
    expect(await y.yaz(() => id, sec)).toEqual({ oneriId: id, durum: 'uygulandi' });
    expect(d.uygulananlar).toEqual([id]);
    const onay = d.db.get<{ run_id: string; task_id: string; status: string }>('SELECT run_id, task_id, status FROM approval');
    expect(onay).toEqual({ run_id: 'kosu-1', task_id: 'gorev-1', status: 'izin' });
  });

  it('kullanıcı görevi değilse yalnız kart açar ve istenen eylemi kartın özetine yazar', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu({ dogrudan: false }), d.kuyruk());
    const id = kartEkle(d.db, 'yillik_ucret_ihlali');
    expect(await y.yaz(() => id, sec)).toEqual({ oneriId: id, durum: 'kart_acildi' });
    expect(d.onizlenenler).toEqual([]);
    expect(d.uygulananlar).toEqual([]);
    expect(d.db.get('SELECT 1 AS v FROM approval')).toBeUndefined();
    expect(d.db.get<{ k: string }>('SELECT kanit_ozeti AS k FROM musteri_oneri WHERE id = ?', id)?.k).toContain('showcase_erteleme');
  });

  it('bu koşuda okunmamış müşteriye yalnız kart; başka müşterinin kaydı reddedilir; yeni müşteri kart', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu({ okunanMusteriler: new Set() }), d.kuyruk());
    expect((await y.yaz(() => kartEkle(d.db, 'tahsilat'), sec)).durum).toBe('kart_acildi');
    await expect(y.yaz(() => 1, { kapsam: { musteriId: M1, hedefMusteri: M2 } })).rejects.toMatchObject({ kod: 'musteri_uyusmuyor' });
    const t = new FinansYazici(d.s, d.kosu(), d.kuyruk());
    expect((await t.yaz(() => kartEkle(d.db, 'kayit_duzeltme'), { kapsam: { musteriId: null, hedefMusteri: null } })).durum).toBe('kart_acildi');
  });

  it('salt okunur koşu yazmaz', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu({ yazabilir: false }), d.kuyruk());
    await expect(y.yaz(() => 1, sec)).rejects.toMatchObject({ kod: 'salt_okunur' });
  });

  it('koşu başına 40 yazımdan sonra kart da açmaz', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu({ dogrudan: false }), d.kuyruk());
    let acilan = 0;
    for (let i = 0; i < KOSU_YAZIM_TAVANI; i += 1) await y.yaz(() => { acilan += 1; return kartEkle(d.db, 'tahsilat'); }, sec);
    await expect(y.yaz(() => { acilan += 1; return 1; }, sec)).rejects.toMatchObject({ kod: 'yazim_tavani' });
    expect(acilan).toBe(KOSU_YAZIM_TAVANI);
  });

  it('kayıt modunda ve hedef değişince yazmaz', async () => {
    const d = sahteDefter();
    await expect(new FinansYazici(d.s, d.kosu({ kayitModuAcik: () => true }), d.kuyruk()).yaz(() => 1, sec)).rejects.toMatchObject({ kod: 'kayit_modu' });
    d.s.hedefGecerli = () => false;
    await expect(new FinansYazici(d.s, d.kosu(), d.kuyruk()).yaz(() => 1, sec)).rejects.toMatchObject({ kod: 'hedef_degisti' });
  });

  it('önizlemeden sonra kayıt modu açılırsa gönderim yapılmaz', async () => {
    const d = sahteDefter();
    let kayit = false;
    const onizle = d.s.uygulayici.onizle.bind(d.s.uygulayici);
    d.s.uygulayici.onizle = (p) => { const o = onizle(p); kayit = true; return o; };
    const y = new FinansYazici(d.s, d.kosu({ kayitModuAcik: () => kayit }), d.kuyruk());
    await expect(y.yaz(() => kartEkle(d.db, 'tahsilat'), sec)).rejects.toMatchObject({ kod: 'kayit_modu' });
    expect(d.uygulananlar).toEqual([]);
  });

  it('hız sınırında kart yeniden önizlenip uygulanır', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu(), d.kuyruk());
    const id = kartEkle(d.db, 'tahsilat');
    let n = 0;
    d.bozucu.f = () => (++n === 1 ? new IpcHatasi('crm_hiz_siniri', 'x') : null);
    expect((await y.yaz(() => id, sec)).durum).toBe('uygulandi');
    expect(d.onizlenenler).toEqual([id, id]);
    expect(d.saat.beklemeler).toContain(HIZ_BEKLEME_MS);
  });

  it('kesin hata ve belirsiz yazım sonuç olarak döner', async () => {
    const d = sahteDefter();
    const y = new FinansYazici(d.s, d.kosu(), d.kuyruk());
    d.bozucu.f = () => new IpcHatasi('onizleme_bayat', 'Kayıt değişti');
    expect(await y.yaz(() => kartEkle(d.db, 'tahsilat'), sec)).toMatchObject({ durum: 'hata', hata: 'onizleme_bayat' });
    d.bozucu.f = () => 'belirsiz';
    expect(await y.yaz(() => kartEkle(d.db, 'tahsilat'), sec)).toMatchObject({ durum: 'bekleyen_makbuz' });
  });

  it('fatura gerekmez: uygulanınca kart açılışının yerel işaretini geri koyar', async () => {
    const d = sahteDefter();
    const isaretler = new Map<string, boolean>();
    faturaKur(d, isaretler, []);
    const odemeId = odemeEkle(d.db, { vade: '2025-01-01', tutar: 100, durum: 'odendi' });
    expect((await new FinansYazici(d.s, d.kosu(), d.kuyruk()).faturaGerekmez(odemeId, 'Geçmiş tahsilat', kendi)).durum).toBe('uygulandi');
    expect(isaretler.has(odemeId)).toBe(false);
  });

  it('fatura gerekmez yalnız kart yolunda yerel tercihi değiştirmez, yanıltıcı kart bırakmaz', async () => {
    const d = sahteDefter();
    const isaretler = new Map<string, boolean>();
    const silinen: string[] = [];
    faturaKur(d, isaretler, silinen);
    const odemeId = odemeEkle(d.db, { vade: '2025-01-01', tutar: 100, durum: 'odendi' });
    const r = await new FinansYazici(d.s, d.kosu({ dogrudan: false }), d.kuyruk()).faturaGerekmez(odemeId, 'Geçmiş tahsilat', kendi);
    expect(r.durum).toBe('kart_acilmadi');
    expect(isaretler.has(odemeId)).toBe(false);
    expect(silinen).toEqual([odemeId]);
    expect(d.db.get<{ durum: string }>('SELECT durum FROM musteri_oneri WHERE id = ?', r.oneriId)?.durum).toBe('gecersiz');
  });
});
