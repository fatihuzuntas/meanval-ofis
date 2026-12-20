import { describe, expect, it } from 'vitest';
import type { MacBildirimYuku } from '@ofis/contracts';
import { MacKanali, type MacBaglantisi } from '../../src/bildirim/index.js';

class SahteBaglanti implements MacBaglantisi {
  readonly cerceveler: { tur: string; yuk?: unknown }[] = [];
  yazilabilir = true;
  #kapanis: (() => void)[] = [];
  constructor(readonly baglantiNo: number) {}
  cerceveGonder(cerceve: { tur: string }): boolean {
    if (!this.yazilabilir) return false;
    this.cerceveler.push(cerceve);
    return true;
  }
  kapaninca(fn: () => void): void {
    this.#kapanis.push(fn);
  }
  kopar(): void {
    this.yazilabilir = false;
    for (const fn of this.#kapanis.splice(0)) fn();
  }
}

const yuk = (outboxId = 'o1'): MacBildirimYuku => ({ outboxId, tur: 'hatirlatma', dilim: 'sabah', eylemler: ['aldim', 'ertele'] });

function kur(): { k: MacKanali; mod: { acik: boolean }; saat: { t: number } } {
  const mod = { acik: false };
  const saat = { t: 1_000 };
  return { k: new MacKanali({ kayitModuAcik: () => mod.acik, saat: () => saat.t }), mod, saat };
}

describe('MacKanali — teslim', () => {
  it('main yoksa bekliyor; geçerlilik dolunca suresi_doldu', () => {
    const { k, saat } = kur();
    expect(k.gonder(yuk(), 5_000)).toBe('bekliyor');
    saat.t = 5_000;
    expect(k.gonder(yuk(), 5_000)).toBe('suresi_doldu');
  });

  it('abone olunca çerçeve itilir; tekrar çağrı çift itmez', () => {
    const { k } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    expect(k.gonder(yuk(), 5_000)).toBe('iletildi');
    expect(k.gonder(yuk(), 5_000)).toBe('iletildi');
    expect(b.cerceveler).toEqual([{ tur: 'bildirim.mac', yuk: yuk() }]);
  });

  it('kayıt modunda itilmez (bekliyor), süre dolarsa suresi_doldu', () => {
    const { k, mod, saat } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    mod.acik = true;
    expect(k.gonder(yuk(), 5_000)).toBe('bekliyor');
    expect(b.cerceveler).toHaveLength(0);
    saat.t = 6_000;
    expect(k.gonder(yuk(), 5_000)).toBe('suresi_doldu');
    mod.acik = false;
    saat.t = 1_000;
    expect(k.gonder(yuk(), 5_000)).toBe('iletildi');
  });

  it('yazılamayan bağlantıda bekliyor kalır ve kayıt tutulmaz', () => {
    const { k } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    b.yazilabilir = false;
    expect(k.gonder(yuk(), 5_000)).toBe('bekliyor');
    b.yazilabilir = true;
    expect(k.gonder(yuk(), 5_000)).toBe('iletildi');
  });

  it('bağlantı kopunca bağlı değil; yeni abone gösterilmemişi yeniden itebilir', () => {
    const { k } = kur();
    const b1 = new SahteBaglanti(1);
    k.abone(b1);
    k.gonder(yuk('a'), 5_000);
    k.gonder(yuk('b'), 5_000);
    k.sonucAl(1, { outboxId: 'b', gosterildi: true });
    b1.kopar();
    expect(k.bagliMi).toBe(false);
    expect(k.gonder(yuk('c'), 5_000)).toBe('bekliyor');
    const b2 = new SahteBaglanti(2);
    k.abone(b2);
    expect(k.gonder(yuk('a'), 5_000)).toBe('iletildi'); // gösterildiği bilinmiyordu: yeniden itildi
    expect(k.gonder(yuk('b'), 5_000)).toBe('iletildi'); // gösterilmişti: çift itilmez
    expect(b2.cerceveler.map((c) => (c.yuk as MacBildirimYuku).outboxId)).toEqual(['a']);
  });

  it('eski bağlantının kapanışı yeni aboneyi düşürmez', () => {
    const { k } = kur();
    const b1 = new SahteBaglanti(1);
    k.abone(b1);
    const b2 = new SahteBaglanti(2);
    k.abone(b2);
    b1.kopar();
    expect(k.bagliMi).toBe(true);
  });

  it('şemaya uymayan yük itilmez', () => {
    const { k } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    const bozuk = { outboxId: '', tur: 'hatirlatma', eylemler: [] } as MacBildirimYuku;
    expect(k.gonder(bozuk, 5_000)).toBe('bekliyor');
    expect(b.cerceveler).toHaveLength(0);
  });
});

describe('MacKanali — sonuç ve kapatma', () => {
  it('gosterildi yalnız itilmiş kimlik ve abone bağlantı için kabul edilir', () => {
    const { k } = kur();
    const b = new SahteBaglanti(7);
    k.abone(b);
    const alinan: unknown[] = [];
    k.sonucDinle((id, s) => alinan.push([id, s]));
    expect(k.sonucAl(7, { outboxId: 'yok', gosterildi: true })).toEqual({ kabul: false });
    k.gonder(yuk(), 5_000);
    expect(k.sonucAl(99, { outboxId: 'o1', gosterildi: true })).toEqual({ kabul: false });
    expect(k.sonucAl(7, { outboxId: 'o1', gosterildi: true })).toEqual({ kabul: true });
    expect(k.sonucAl(7, { outboxId: 'o1', gosterildi: true })).toEqual({ kabul: false });
    expect(alinan).toEqual([['o1', { gosterildi: true }]]);
  });

  it('yanıtta ilk yazan kazanır', () => {
    const { k } = kur();
    k.abone(new SahteBaglanti(1));
    k.gonder(yuk(), 5_000);
    const alinan: unknown[] = [];
    k.sonucDinle((id, s) => alinan.push([id, s]));
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'aldim' })).toEqual({ kabul: true });
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'ertele' })).toEqual({ kabul: false });
    expect(alinan).toEqual([['o1', { yanit: 'aldim' }]]);
  });

  it('bilinmeyen kimliğe yanıt (host yeniden başlamış) dinleyiciye iletilir', () => {
    const { k } = kur();
    k.abone(new SahteBaglanti(1));
    const alinan: unknown[] = [];
    k.sonucDinle((id, s) => alinan.push([id, s]));
    expect(k.sonucAl(1, { outboxId: 'eski', yanit: 'aldim' })).toEqual({ kabul: true });
    expect(alinan).toEqual([['eski', { yanit: 'aldim' }]]);
  });

  it('dinleyici hatası kanalı bozmaz', () => {
    const { k } = kur();
    k.abone(new SahteBaglanti(1));
    k.gonder(yuk(), 5_000);
    k.sonucDinle(() => {
      throw new Error('x');
    });
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'aldim' })).toEqual({ kabul: true });
  });

  it('kapat: itilmişse macKapat çerçevesi; bilinmiyorsa false', () => {
    const { k } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    expect(k.kapat('yok')).toBe(false);
    k.gonder(yuk(), 5_000);
    expect(k.kapat('o1')).toBe(true);
    expect(b.cerceveler.at(-1)).toEqual({ tur: 'bildirim.macKapat', yuk: { outboxId: 'o1' } });
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'aldim' })).toEqual({ kabul: false });
  });

  it('hepsiniKapat: yanıtlanmamışları kapattırır, yanıtlananı atlar', () => {
    const { k } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    for (const id of ['a', 'b', 'c']) k.gonder(yuk(id), 5_000);
    k.sonucAl(1, { outboxId: 'c', yanit: 'aldim' });
    expect(k.hepsiniKapat()).toEqual({ kapatilan: 2, kapatilamayan: 0 });
    const kapatilan = b.cerceveler.filter((c) => c.tur === 'bildirim.macKapat').map((c) => (c.yuk as { outboxId: string }).outboxId);
    expect(kapatilan.sort()).toEqual(['a', 'b']);
  });

  it('süresi geçen kayıtlar budanır', () => {
    const { k, saat } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    k.gonder(yuk(), 5_000);
    saat.t = 5_000 + 24 * 60 * 60 * 1000;
    expect(k.gonder(yuk('yeni'), saat.t + 1000)).toBe('iletildi');
    expect(k.kapat('o1')).toBe(false);
  });
});

describe('MacKanali — 3. tur', () => {
  // Bulgu macKanali.ts:73 — ad yalnız onaylı macBildirimdeAd ile main'e gider.
  it('ad varsayılan olarak çerçeveden düşer; yalnız onaylı ayar açıkken gider', () => {
    const b = new SahteBaglanti(1);
    const kapali = new MacKanali({ kayitModuAcik: () => false });
    kapali.abone(b);
    expect(kapali.gonder({ ...yuk('a1'), ad: 'kanarya-ilac' }, Date.now() + 60_000)).toBe('iletildi');
    expect(JSON.stringify(b.cerceveler)).not.toContain('kanarya-ilac');
    expect(b.cerceveler[0]).toEqual({ tur: 'bildirim.mac', yuk: yuk('a1') });

    const ayar = { ad: false };
    const c = new SahteBaglanti(2);
    const acik = new MacKanali({ kayitModuAcik: () => false, adIzinli: () => ayar.ad });
    acik.abone(c);
    acik.gonder({ ...yuk('a2'), ad: 'kanarya-ilac' }, Date.now() + 60_000);
    ayar.ad = true;
    acik.gonder({ ...yuk('a3'), ad: 'kanarya-ilac' }, Date.now() + 60_000);
    expect(c.cerceveler.map((f) => (f.yuk as { ad?: string }).ad)).toEqual([undefined, 'kanarya-ilac']);
    // Ayar okunamazsa ad gitmez.
    const bozuk = new MacKanali({
      kayitModuAcik: () => false,
      adIzinli: () => {
        throw new Error('config yok');
      },
    });
    const d = new SahteBaglanti(3);
    bozuk.abone(d);
    bozuk.gonder({ ...yuk('a4'), ad: 'kanarya-ilac' }, Date.now() + 60_000);
    expect(JSON.stringify(d.cerceveler)).not.toContain('kanarya-ilac');
  });

  // Bulgu macKanali.ts:93 — kayıt modunda kapatılan bildirim "yanıtlandı" sayılmaz.
  it('hepsiniKapat sonrası mod kapanınca yeniden itilir ve geç yanıt kabul edilir', () => {
    const { k, mod } = kur();
    const b = new SahteBaglanti(1);
    k.abone(b);
    k.gonder(yuk(), 5_000);
    mod.acik = true;
    expect(k.hepsiniKapat()).toEqual({ kapatilan: 1, kapatilamayan: 0 });
    expect(k.gonder(yuk(), 5_000)).toBe('bekliyor');
    mod.acik = false;
    expect(k.gonder(yuk(), 5_000)).toBe('iletildi');
    expect(b.cerceveler.filter((c) => c.tur === 'bildirim.mac')).toHaveLength(2);
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'aldim' })).toEqual({ kabul: true });
  });

  it('kayıt modunda kapatılıp Bildirim Merkezi’nden gelen geç yanıt bir kez kabul edilir', () => {
    const { k } = kur();
    k.abone(new SahteBaglanti(1));
    k.gonder(yuk(), 5_000);
    k.hepsiniKapat();
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'aldim' })).toEqual({ kabul: true });
    expect(k.sonucAl(1, { outboxId: 'o1', yanit: 'aldim' })).toEqual({ kabul: false });
  });

  // Bulgu kopruDogrulama.ts:12 (host tarafı) — yanıt yalnız sunulan eylemlerden; bilinmeyen kimlik tekrarı yok.
  it('sunulmayan eylem reddedilir; bilinmeyen kimliğe ikinci yanıt reddedilir', () => {
    const { k } = kur();
    k.abone(new SahteBaglanti(1));
    k.gonder({ outboxId: 'tek', tur: 'hatirlatma', eylemler: ['aldim'] }, 5_000);
    expect(k.sonucAl(1, { outboxId: 'tek', yanit: 'ertele' })).toEqual({ kabul: false });
    expect(k.sonucAl(1, { outboxId: 'tek', yanit: 'aldim' })).toEqual({ kabul: true });
    expect(k.sonucAl(1, { outboxId: 'eski', yanit: 'aldim' })).toEqual({ kabul: true });
    expect(k.sonucAl(1, { outboxId: 'eski', yanit: 'ertele' })).toEqual({ kabul: false });
  });
});
