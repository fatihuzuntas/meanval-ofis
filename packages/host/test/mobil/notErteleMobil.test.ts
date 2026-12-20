// Telefondan "Yarına": hedef Mac'te İstanbul takviminde hesaplanır; yazım mevcut NotlarServisi.ertele ile.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kimlikUret, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import { notlarServisiKur, type NotlarServisi } from '../../src/kisisel/notlar/servis.js';
import { BugunKaynagi, type BugunKurulumu } from '../../src/mobil/bugun.js';
import { dagiticiKur, type DagiticiKurulumu } from '../../src/mobil/dagit.js';
import type { IslemBaglami } from '../../src/mobil/gelen.js';
import type { MobilKopruKurulumu } from '../../src/mobil/index.js';
import { kasaKur } from '../kisisel/notlar/kurulum.js';
import { akit, kopruTestKur, type TestKurulumu } from './sahteRole.js';

type Ertele = Extract<TelYuk, { tur: 'not.ertele' }>;
const z = (s: string): number => Date.parse(s);
const G23_1000 = z('2026-11-23T07:00:00Z'); // 10:00 İstanbul
const G23_2350 = z('2026-11-23T20:50:00Z');
const G24_0010 = z('2026-11-23T21:10:00Z');

let dizin: string;
let kasa: ReturnType<typeof kasaKur>;
let notlar: NotlarServisi;
let saat = G23_1000;
let acik = true;
let bugun: BugunKaynagi;

function yeniBugun(): BugunKaynagi {
  return new BugunKaynagi({
    kasa: () => (acik ? { durum: 'acik' } : null), notlar: () => notlar, saat: () => saat,
  } as unknown as BugunKurulumu);
}

beforeEach(() => {
  dizin = mkdtempSync(join(tmpdir(), 'not-ertele-'));
  kasa = kasaKur(join(dizin, 'k.db'));
  notlar = notlarServisiKur({ kasa: () => kasa, ayar: () => ({ etkin: true }), simdi: () => saat });
  saat = G23_1000;
  acik = true;
  bugun = yeniBugun();
});

afterEach(() => {
  kasa.db.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

const yuk = (notId: string, revizyon = 1): Ertele => ({ tur: 'not.ertele', islemId: kimlikUret(), notId, revizyon });
const canli = (): IslemBaglami => ({ cihazId: 'tel-1', zaman: saat, cevrimdisi: false });
const cevrimdisi = (zaman: number): IslemBaglami => ({ cihazId: 'tel-1', zaman, cevrimdisi: true });
const yap = (vade: string | null, ek: Record<string, unknown> = {}) =>
  notlar.kaydet({ tur: 'yapilacak', sinif: 'ozel', baslik: 'GIZLI-BASLIK', ...(vade === null ? {} : { vade, vadeSaati: '14:30' }), ...ek }).id;
const al = (id: string) => notlar.liste('hepsi').ogeler.find((o) => o.id === id)!;

describe('notErtele: hedef ve yazım', () => {
  it('canlıda host gününe göre yarın; başlık, saat ve sınıf korunur, revizyon bir artar', () => {
    const id = yap('2026-11-23');
    expect(bugun.notErtele(yuk(id), canli())).toEqual({ durum: 'tamam' });
    expect(al(id)).toMatchObject({ vade: '2026-11-24', revizyon: 2, vadeSaati: '14:30', sinif: 'ozel', baslik: { deger: 'GIZLI-BASLIK' } });
  });

  it('gecikmiş ve tarihsiz yapılacak da yarına gider', () => {
    const eski = yap('2026-11-20');
    const tarihsiz = yap(null);
    expect(bugun.notErtele(yuk(eski), canli()).durum).toBe('tamam');
    expect(bugun.notErtele(yuk(tarihsiz), canli()).durum).toBe('tamam');
    expect(al(eski).vade).toBe('2026-11-24');
    expect(al(tarihsiz)).toMatchObject({ vade: '2026-11-24', revizyon: 2 });
  });

  it('23.50’de oluşturulup 00.10’da işlenen zarf zarf gününe göre yarına yazar (çevrimdışı)', () => {
    const id = yap('2026-11-23');
    saat = G24_0010;
    expect(bugun.notErtele(yuk(id), cevrimdisi(G23_2350)).durum).toBe('tamam');
    expect(al(id).vade).toBe('2026-11-24');
    // 00.10'da dokunulan canlı zarf yeni günün yarınına gider.
    const id2 = yap('2026-11-23');
    bugun.notErtele(yuk(id2), canli());
    expect(al(id2).vade).toBe('2026-11-25');
  });

  it('telefon kuyruğunda gece yarısını geçen zarf canlı sayılsa da dokunuş gününe göre yazar', () => {
    const id = yap('2026-11-23');
    saat = G24_0010;
    expect(bugun.notErtele(yuk(id), { cihazId: 'tel-1', zaman: G23_2350, cevrimdisi: false }).durum).toBe('tamam');
    expect(al(id).vade).toBe('2026-11-24');
  });

  it('canlıda ileri saat kayması da host saatiyle sınırlanır', () => {
    const id = yap('2026-11-23');
    expect(bugun.notErtele(yuk(id), { cihazId: 'tel-1', zaman: z('2026-11-28T10:00:00Z'), cevrimdisi: false }).durum).toBe('tamam');
    expect(al(id).vade).toBe('2026-11-24');
  });

  it('ileri saat kayması host saatiyle sınırlanır', () => {
    const id = yap('2026-11-23');
    expect(bugun.notErtele(yuk(id), cevrimdisi(z('2026-11-28T10:00:00Z'))).durum).toBe('tamam');
    expect(al(id).vade).toBe('2026-11-24');
  });

  it('kurtarma gece yarısı sonrası aynı hedefi korur; yazılmışsa yeniden yazmaz', () => {
    const id = yap('2026-11-23');
    expect(bugun.notErtele(yuk(id), canli()).durum).toBe('tamam'); // 23 Kas 10:00 → 24
    expect(al(id).revizyon).toBe(2);
    saat = G24_0010;
    const k = { ...cevrimdisi(G23_2350), kurtarma: { alindi: G23_2350, yetkili: false } };
    const ayni = yuk(id);
    expect(bugun.notErtele(ayni, k)).toEqual({ durum: 'tamam' });
    expect(bugun.notErtele(ayni, k)).toEqual({ durum: 'tamam' });
    expect(al(id)).toMatchObject({ vade: '2026-11-24', revizyon: 2 });
    // Yazım hiç yapılmamışsa kurtarma kayıtlı alım gününe göre yazar: 25 değil 24.
    const bekleyen = yap('2026-11-23');
    expect(bugun.notErtele(yuk(bekleyen), k).durum).toBe('tamam');
    expect(al(bekleyen)).toMatchObject({ vade: '2026-11-24', revizyon: 2 });
  });
});

describe('notErtele: yazımdan önce ret', () => {
  const degismedi = (id: string, vade: string | null, revizyon = 1) => expect(al(id)).toMatchObject({ vade, revizyon });

  it('harici satır salt okunur', () => {
    expect(bugun.notErtele(yuk('harici:abc'), canli())).toEqual({ durum: 'ret', kod: 'salt_okunur' });
  });

  it('kilitli kasa', () => {
    const id = yap('2026-11-23');
    acik = false;
    expect(bugun.notErtele(yuk(id), canli())).toEqual({ durum: 'ret', kod: 'kasa_kilitli' });
    degismedi(id, '2026-11-23');
  });

  it('eski revizyon', () => {
    const id = yap('2026-11-23');
    expect(bugun.notErtele(yuk(id, 1), canli()).durum).toBe('tamam');
    expect(bugun.notErtele(yuk(id, 1), canli())).toEqual({ durum: 'ret', kod: 'revizyon_uyusmuyor' });
    degismedi(id, '2026-11-24', 2);
  });

  it('ileri vade (Yaklaşan) yazılmaz', () => {
    const id = yap('2026-11-25');
    expect(bugun.notErtele(yuk(id), canli())).toEqual({ durum: 'ret', kod: 'desteklenmiyor' });
    degismedi(id, '2026-11-25');
  });

  it('tamamlanmış ve bilinmeyen öğe', () => {
    const id = yap('2026-11-23');
    notlar.tamamla(id, 1, true);
    expect(bugun.notErtele(yuk(id, 2), canli())).toEqual({ durum: 'ret', kod: 'not_yok' });
    expect(bugun.notErtele(yuk('yok'), canli())).toEqual({ durum: 'ret', kod: 'not_yok' });
  });
});

describe('dagit: not.ertele', () => {
  function kur(durum: 'tamam' | 'ret') {
    const yenile = vi.fn(async () => undefined);
    const bugunYenile = vi.fn(async () => undefined);
    const cihaz = { id: 'tel-1' };
    const dagit = dagiticiKur({
      bugun: { notErtele: () => (durum === 'tamam' ? { durum } : { durum, kod: 'not_yok' }) },
      push: { yenile }, anliklar: { bugun: bugunYenile }, cihaz: () => cihaz,
    } as unknown as DagiticiKurulumu);
    return { dagit, yenile, bugunYenile, cihaz };
  }

  it('başarıda Bugün paketi ve push planı tazelenir; retle tazelenmez', async () => {
    const t = kur('tamam');
    await t.dagit(yuk('n1'), canli());
    expect(t.bugunYenile).toHaveBeenCalledOnce();
    expect(t.yenile).toHaveBeenCalledWith(t.cihaz);
    const r = kur('ret');
    expect((await r.dagit(yuk('n1'), canli())).durum).toBe('ret');
    expect(r.bugunYenile).not.toHaveBeenCalled();
    expect(r.yenile).not.toHaveBeenCalled();
  });
});

describe('uçtan uca: tekrar teslim tek revizyon artışı', () => {
  let t: TestKurulumu;
  let e2eKasa: ReturnType<typeof kasaKur>;
  let e2eNotlar: NotlarServisi;

  beforeEach(async () => {
    e2eKasa = kasaKur(join(dizin, 'e2e.db'));
    e2eNotlar = notlarServisiKur({ kasa: () => e2eKasa, ayar: () => ({ etkin: true }), simdi: () => t.zaman.saat() });
    t = kopruTestKur({
      ek: {
        kisiselMk: { notlar: e2eNotlar, takvim: { etkinMi: () => false } } as unknown as MobilKopruKurulumu['kisiselMk'],
        kasa: { al: () => ({ durum: 'acik' }) } as unknown as MobilKopruKurulumu['kasa'],
      },
    });
  });

  afterEach(() => {
    t.kopru.baglanti.kapat();
    t.db.kapat();
    e2eKasa.db.kapat();
  });

  it('aynı işlem kimliğiyle yeniden gelen zarf ikinci kez yazmaz, kayıtlı sonuç döner', async () => {
    const h = await t.hazirla();
    await t.baglan();
    const { id } = e2eNotlar.kaydet({ tur: 'yapilacak', sinif: 'ozel', baslik: 'E2E-GIZLI', vade: '2026-11-23', vadeSaati: '09:15' });
    const y = yuk(id);
    for (let tur = 0; tur < 2; tur++) {
      t.role.tmEkle(await h.tel.zarf(y, h.macX, t.zaman.simdi));
      await akit(20);
    }
    const son = Date.now() + 10_000;
    let sonuclar: MacYuk[] = [];
    while (Date.now() < son && sonuclar.length < 2) {
      sonuclar = (await t.yukler(h.tel, h.macEd)).filter((m: MacYuk) => m.tur === 'islem.sonuc' && m.islemId === y.islemId);
      await akit(2);
    }
    const kayit = e2eNotlar.liste('hepsi').ogeler.find((o) => o.id === id)!;
    expect(kayit).toMatchObject({ vade: '2026-11-24', revizyon: 2, vadeSaati: '09:15', baslik: { deger: 'E2E-GIZLI' } });
    expect(t.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM mobil_gelen WHERE tur = 'not.ertele'")).toEqual({ n: 1 });
    // İkinci teslim yeniden yürütülmez; kayıtlı başarı `zaten` olarak döner.
    expect(sonuclar.map((m) => (m.tur === 'islem.sonuc' ? m.durum : null))).toEqual(['tamam', 'zaten']);
  });
});
