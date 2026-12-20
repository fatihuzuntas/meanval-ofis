import { describe, expect, it } from 'vitest';
import type { MacEylem, MacSonucParams } from '@ofis/contracts';
import {
  bildirimMetni,
  eylemUrlCoz,
  MacBildirimYoneticisi,
  miniPencereHtml,
  type BildirimKapisi,
  type MiniOlaylar,
  type YerelGirdi,
  type YerelOlaylar,
} from '../src/main/bildirimMantik.js';

interface YerelKayit {
  girdi: YerelGirdi;
  olaylar: YerelOlaylar;
  kapandi: boolean;
}
interface MiniKayit {
  girdi: YerelGirdi;
  olaylar: MiniOlaylar;
  kapandi: boolean;
}

function sahteKapi(destek = { bildirim: true, eylemDugmesi: true }): {
  kapi: BildirimKapisi;
  yerel: YerelKayit[];
  mini: MiniKayit[];
  yerelFirlat: { var: boolean };
} {
  const yerel: YerelKayit[] = [];
  const mini: MiniKayit[] = [];
  const yerelFirlat = { var: false };
  const kapi: BildirimKapisi = {
    destek: () => destek,
    yerelGoster: (girdi, olaylar) => {
      if (yerelFirlat.var) throw new Error('x');
      const k: YerelKayit = { girdi, olaylar, kapandi: false };
      yerel.push(k);
      return { kapat: () => void (k.kapandi = true) };
    },
    miniPencere: (girdi, olaylar) => {
      const k: MiniKayit = { girdi, olaylar, kapandi: false };
      mini.push(k);
      return { kapat: () => void (k.kapandi = true) };
    },
  };
  return { kapi, yerel, mini, yerelFirlat };
}

const cerceve = (outboxId = 'o1', ek: Record<string, unknown> = {}): unknown => ({
  tur: 'bildirim.mac',
  yuk: { outboxId, tur: 'hatirlatma', dilim: 'sabah', eylemler: ['aldim', 'ertele'], ...ek },
});

function kur(destek?: { bildirim: boolean; eylemDugmesi: boolean }) {
  const s = sahteKapi(destek);
  const sonuclar: MacSonucParams[] = [];
  const hata = { var: false };
  const y = new MacBildirimYoneticisi({
    kapi: s.kapi,
    sonucGonder: (p) => {
      if (hata.var) return Promise.reject(new Error('bağlantı yok'));
      sonuclar.push(p);
      return Promise.resolve();
    },
  });
  return { ...s, y, sonuclar, hata };
}

const bosalt = (): Promise<void> => new Promise((coz) => setImmediate(coz));

describe('bildirim metni', () => {
  it('nötr varsayılan; dilim etiketi; ad yalnız verilirse', () => {
    expect(bildirimMetni({ outboxId: 'a', tur: 'hatirlatma', dilim: 'ogle', eylemler: [] })).toBe('Hatırlatma · Öğle');
    expect(bildirimMetni({ outboxId: 'a', tur: 'hatirlatma', eylemler: [] })).toBe('Hatırlatma');
    expect(bildirimMetni({ outboxId: 'a', tur: 'deneme', dilim: 'sabah', eylemler: [] })).toBe('Ofis deneme bildirimi');
    expect(bildirimMetni({ outboxId: 'a', tur: 'hatirlatma', dilim: 'ek2', ad: 'X', eylemler: [] })).toBe('Hatırlatma · Ek 2\nX');
  });
});

describe('yedek pencere HTML ve eylem URL', () => {
  it('HTML betiksiz, CSP kapalı, metin kaçırılmış', () => {
    const html = miniPencereHtml({
      baslik: 'B',
      govde: '<img src=x onerror=alert(1)>\n"q"',
      eylemler: [{ id: 'aldim', etiket: 'Aldım' }],
    });
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('href="ofis-eylem://aldim"');
    expect(html).toContain('&#60;img');
    expect(html).toContain('<br>');
  });

  it('eylemUrlCoz yalnız kesin biçimi kabul eder', () => {
    expect(eylemUrlCoz('ofis-eylem://aldim')).toBe('aldim');
    expect(eylemUrlCoz('ofis-eylem://ertele/')).toBe('ertele');
    for (const kotu of [
      'ofis-eylem://sil',
      'ofis-eylem://aldim/x',
      'ofis-eylem://aldim?a=1',
      'ofis-eylem://aldim#x',
      'ofis-eylem://u:p@aldim',
      'https://aldim',
      'file:///aldim',
      'javascript:aldim',
      'ofis-eylem:aldim',
      '',
      'bozuk url',
    ]) {
      expect(eylemUrlCoz(kotu), kotu).toBeNull();
    }
  });
});

describe('MacBildirimYoneticisi', () => {
  it('yerel bildirim eylem düğmeleriyle gösterilir; show → gosterildi', async () => {
    const { y, yerel, sonuclar } = kur();
    y.cerceveAl(cerceve());
    expect(yerel).toHaveLength(1);
    expect(yerel[0]?.girdi).toEqual({
      baslik: 'Ofis',
      govde: 'Hatırlatma · Sabah',
      eylemler: [
        { id: 'aldim', etiket: 'Aldım' },
        { id: 'ertele', etiket: 'Ertele' },
      ],
    });
    yerel[0]?.olaylar.gosterildi();
    yerel[0]?.olaylar.gosterildi();
    await bosalt();
    expect(sonuclar).toEqual([{ outboxId: 'o1', gosterildi: true }]);
  });

  it('eylem tıklaması → yanit; ikinci tıklama ve kapatma etkisiz; bildirim kapanır', async () => {
    const { y, yerel, sonuclar } = kur();
    y.cerceveAl(cerceve());
    yerel[0]?.olaylar.eylem('ertele');
    yerel[0]?.olaylar.eylem('aldim');
    y.cerceveAl({ tur: 'bildirim.macKapat', yuk: { outboxId: 'o1' } });
    await bosalt();
    expect(sonuclar).toEqual([
      { outboxId: 'o1', gosterildi: true },
      { outboxId: 'o1', yanit: 'ertele' },
    ]);
    expect(yerel[0]?.kapandi).toBe(true);
  });

  it('yükte olmayan eylem reddedilir', async () => {
    const { y, yerel, sonuclar } = kur();
    y.cerceveAl(cerceve('o1', { eylemler: ['aldim'] }));
    yerel[0]?.olaylar.eylem('ertele' as MacEylem);
    await bosalt();
    expect(sonuclar).toEqual([]);
  });

  it('aynı kimlik ikinci kez gösterilmez (idempotent)', () => {
    const { y, yerel } = kur();
    y.cerceveAl(cerceve());
    y.cerceveAl(cerceve());
    expect(yerel).toHaveLength(1);
  });

  it('macKapat bildirimi kapatır ve sonra yanıt gönderilmez', async () => {
    const { y, yerel, sonuclar } = kur();
    y.cerceveAl(cerceve());
    y.cerceveAl({ tur: 'bildirim.macKapat', yuk: { outboxId: 'o1' } });
    expect(yerel[0]?.kapandi).toBe(true);
    yerel[0]?.olaylar.eylem('aldim');
    yerel[0]?.olaylar.gosterildi();
    await bosalt();
    expect(sonuclar).toEqual([]);
    y.cerceveAl({ tur: 'bildirim.macKapat', yuk: { outboxId: 'bilinmiyor' } }); // sessiz
  });

  it('eylem düğmesi desteklenmezse bildirim düğmesiz; tıklayınca yedek pencere', async () => {
    const { y, yerel, mini, sonuclar } = kur({ bildirim: true, eylemDugmesi: false });
    y.cerceveAl(cerceve());
    expect(yerel[0]?.girdi.eylemler).toEqual([]);
    yerel[0]?.olaylar.gosterildi();
    yerel[0]?.olaylar.tiklandi();
    yerel[0]?.olaylar.tiklandi();
    expect(mini).toHaveLength(1);
    expect(mini[0]?.girdi.eylemler.map((e) => e.id)).toEqual(['aldim', 'ertele']);
    mini[0]?.olaylar.eylem('aldim');
    await bosalt();
    expect(sonuclar).toEqual([
      { outboxId: 'o1', gosterildi: true },
      { outboxId: 'o1', yanit: 'aldim' },
    ]);
    expect(mini[0]?.kapandi).toBe(true);
    expect(yerel[0]?.kapandi).toBe(true);
  });

  it('yerel bildirim yoksa doğrudan yedek pencere; gosterildi iletilir', async () => {
    const { y, yerel, mini, sonuclar } = kur({ bildirim: false, eylemDugmesi: false });
    y.cerceveAl(cerceve());
    expect(yerel).toHaveLength(0);
    expect(mini).toHaveLength(1);
    await bosalt();
    expect(sonuclar).toEqual([{ outboxId: 'o1', gosterildi: true }]);
  });

  it('bildirim başarısız olursa (failed ya da fırlatma) yedek pencereye düşer', async () => {
    const a = kur();
    a.y.cerceveAl(cerceve());
    a.yerel[0]?.olaylar.basarisiz();
    expect(a.mini).toHaveLength(1);

    const b = kur();
    b.yerelFirlat.var = true;
    b.y.cerceveAl(cerceve());
    expect(b.mini).toHaveLength(1);
    await bosalt();
    expect(b.sonuclar).toEqual([{ outboxId: 'o1', gosterildi: true }]);
  });

  it('eylemsiz bildirimde yedek pencere açılmaz', () => {
    const { y, yerel, mini } = kur({ bildirim: true, eylemDugmesi: false });
    y.cerceveAl(cerceve('o2', { eylemler: [] }));
    yerel[0]?.olaylar.tiklandi();
    yerel[0]?.olaylar.basarisiz();
    expect(mini).toHaveLength(0);
  });

  it('geçersiz/tanınmayan çerçeve sessizce düşer', () => {
    const { y, yerel, mini } = kur();
    for (const c of [null, 'x', {}, { tur: 'olay' }, { tur: 'bildirim.mac' }, { tur: 'bildirim.mac', yuk: { outboxId: 'a' } },
      { tur: 'bildirim.mac', yuk: { outboxId: 'a', tur: 'hatirlatma', dilim: 'ilac-adi', eylemler: [] } },
      { tur: 'bildirim.mac', yuk: { outboxId: 'a', tur: 'hatirlatma', eylemler: [], ekstra: 1 } }]) {
      y.cerceveAl(c);
    }
    expect(yerel).toHaveLength(0);
    expect(mini).toHaveLength(0);
  });

  it('sonuç gönderilemezse kuyruğa alınır, baglandi() ile yeniden denenir', async () => {
    const { y, yerel, sonuclar, hata } = kur();
    y.cerceveAl(cerceve());
    hata.var = true;
    yerel[0]?.olaylar.eylem('aldim');
    await bosalt();
    expect(y.bekleyenSonucSayisi).toBe(2);
    hata.var = false;
    y.baglandi();
    await bosalt();
    expect(y.bekleyenSonucSayisi).toBe(0);
    expect(sonuclar).toEqual([
      { outboxId: 'o1', gosterildi: true },
      { outboxId: 'o1', yanit: 'aldim' },
    ]);
  });

  it('hepsiniKapat tüm açık bildirimleri kapatır; eski tıklamayı yoksayar ama sonradan aynı outboxId yeniden gösterilebilir', async () => {
    const { y, yerel, sonuclar } = kur();
    y.cerceveAl(cerceve('a'));
    y.cerceveAl(cerceve('b'));
    y.hepsiniKapat();
    expect(yerel.every((k) => k.kapandi)).toBe(true);
    // Kapatılmış eski bildirime geç tıklama işlenmez.
    yerel[0]?.olaylar.eylem('aldim');
    await bosalt();
    expect(sonuclar).toEqual([]);
    // Kayıt modu kapanıp host aynı outboxId'yi yeniden gönderirse gösterilebilir.
    y.cerceveAl(cerceve('a'));
    expect(yerel).toHaveLength(3);
  });
});
