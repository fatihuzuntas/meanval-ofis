// Dalga 12 (Fable 1-5, canlı 1, 3, 10): sayı sözcüğü tokenizer'ı, alan adı/süre/tarih istisnası finans cümlesinde,
// maskeli değer taslağa girmez, hizmet satırında yerel etiket ve sağlayıcı korunur, dönem sonu boş hizmet eksik sayılır.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntakeTaslagi } from '@ofis/contracts';
import { TUTAR_GIZLI, hizmetTutarlariniGeriKoy, tutarMaskele } from '../../src/intake/finans.js';
import { yamaUygula } from '../../src/intake/kanit.js';
import { bosTaslak, eksikAlanlar } from '../../src/intake/taslak.js';
import { istemUret } from '../../src/intake/talimat.js';
import { govdeAl, makbuzUret, makbuzYanit, secim, taslakAc, testKur } from './m1aYardimci.js';
import { SIMDI, bos, cevap, servis } from './yardimci.js';

const G = TUTAR_GIZLI;
let kok = '';
const kapat: (() => void)[] = [];
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-d12-')); });
afterEach(() => {
  for (const fn of kapat.splice(0)) fn();
  rmSync(kok, { recursive: true, force: true });
});

/** fable4.md 1-3 ve canli5.md yeni bulgu 1'in bütün örnekleri: [kullanıcı metni, beklenen maskeli metin]. */
const ORNEKLER: readonly (readonly [string, string])[] = [
  ['Anlaştık 15.000TL.Kalanı sonra', `Anlaştık ${G}.Kalanı sonra`],
  ['Site işi 45bin.Yarısı peşin', `Site işi ${G}.Yarısı peşin`],
  ['Toplam 45k.Sonra konuşuruz', `Toplam ${G}.Sonra konuşuruz`],
  ['Hosting 750 yıllık, bakım 250 aylık', `Hosting ${G} yıllık, bakım ${G} aylık`],
  ['Tahsilat 24 ay vadeli', `Tahsilat ${G} ay vadeli`],
  ['Ödeme 1/2 peşin 1/2 teslimde', `Ödeme ${G}/${G} peşin ${G}/${G} teslimde`],
  ['Fiyat ellibin lira', `Fiyat ${G}`],
  ['yüzbin TL', G],
  ['Bütçe ikiyüzbin', `Bütçe ${G}`],
  ['beşyüz', G],
  ['kırk beşe anlaştık', `${G} anlaştık`],
  ['Fiyat kırk beşe indi', `Fiyat ${G} indi`],
  ['iki bin beş yüz', G],
  ['Fiyat bin beş yüz', `Fiyat ${G}`],
  ['ELLI BIN TL', G],
  ['45 LIRA', G],
  ['FIYAT kırk beş', `FIYAT ${G}`],
  ['Fiyat? Kırk beş.', `Fiyat? ${G}.`],
  ['Rakam kırk beş', `Rakam ${G}`],
  ['Fiyat onbeşbin TL', `Fiyat ${G}`],
  ['Toplam ellibin', `Toplam ${G}`],
  ['Pesinat yirmibes bin', `Pesinat ${G}`],
  ['ayrica onbes TL', `ayrica ${G}`],
  ['yüz elli', G],
  ['seksen yedi bin altı yüz elli dört', G],
  ['proje bin', `proje ${G}`],
  ['Fiyat? Kırk.', `Fiyat? ${G}.`],
  ['ONBEŞBİN', G],
  ['Fiyat kırk beşte kaldı, dörde böleriz', `Fiyat ${G} kaldı, ${G} böleriz`],
];

/** İstemdeki kullanıcı/çalışan metni: "Önceki konuşma" başlığından sona kadar. */
function konusmaBolumu(istem: string): string {
  const i = istem.indexOf('Önceki konuşma');
  expect(i).toBeGreaterThan(-1);
  return istem.slice(i);
}

function taslakJson(istem: string): Record<string, { deger?: unknown; durum: string }> {
  const satir = istem.split('\n\n').find((p) => p.startsWith('Taslağın şimdiki hâli (JSON):\n'));
  return JSON.parse(String(satir).slice('Taslağın şimdiki hâli (JSON):\n'.length)) as Record<string, { deger?: unknown; durum: string }>;
}

describe('Fable 1-3, canlı 1: sayı sözcüğü, alan adı, süre ve tarih son istemde sızmaz', () => {
  it.each(ORNEKLER)('"%s" maskelenir', (ifade, beklenen) => {
    expect(tutarMaskele(ifade)).toBe(beklenen);
  });

  it.each(ORNEKLER)('"%s" geçmişte, son mesajda ve taslak metninde sağlayıcı istemine maskeli girer', (ifade, beklenen) => {
    const taslak = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    taslak['aciklama'] = { deger: ifade, kaynak: 'kullanici', durum: 'dolu' };
    const istem = istemUret(taslak as unknown as IntakeTaslagi, [{ rol: 'kullanici', metin: ifade }], ifade, SIMDI);
    const konusma = konusmaBolumu(istem);
    expect(konusma).toContain(`[Kullanıcı] ${beklenen}`);
    expect(konusma).toContain(`<<<\n${beklenen}\n>>>`);
    expect(konusma).not.toMatch(/\p{N}/u);
    expect(taslakJson(istem)['aciklama']?.deger).toBe(beklenen);
  });

  it('süre istisnası -lık/-lik/-luk ekli biçimde uygulanmaz; eksiz süre korunur', () => {
    for (const m of ['6 aylık', '1 yıllık', '2 haftalık', '30 günlük', '2 senelik']) {
      expect(tutarMaskele(`teslim ${m} olsun`)).not.toMatch(/\d/);
    }
    for (const m of ['6 ay', '30 gün', '2 hafta', '1 yıl', '6 ayda']) expect(tutarMaskele(`teslim ${m} olsun`)).toBe(`teslim ${m} olsun`);
  });

  it('dar para listesinde tarih/süre korunmaz; hizmet ve vade sözcüğü yalnız sayı sözcüğü bağlamıdır (dalga 14, Fable 3)', () => {
    for (const m of ['peşin 2 hafta', 'rakam 15 Aralık', 'Ödeme 15/12', 'peşin 1/2', 'tahsilat 6 ay', 'taksit 15 Aralık']) {
      expect(tutarMaskele(m)).not.toMatch(/\d/);
    }
    for (const m of ['vade 15 Aralık', 'kalanı 30 gün', 'toplam 6 ay', 'hosting 1 yıl', 'bakım 6 ay', 'domain 1 yıl', 'sunucu 6 ay',
      'yenileme 15 Aralık', 'abonelik 1 yıl']) {
      expect(tutarMaskele(m)).toBe(m);
    }
    expect(tutarMaskele('başlangıç 15/12 olsun')).toBe('başlangıç 15/12 olsun');
  });

  it('alan adı istisnası tutar etiketli adayda uygulanmaz; harfli ya da rakamlı alan adı korunur', () => {
    expect(tutarMaskele('site2go.com')).toBe('site2go.com');
    expect(tutarMaskele('Toplam 45k.com')).not.toMatch(/\d/);
    expect(tutarMaskele('teslim kanarya-alanadi.com.tr olsun')).toBe('teslim kanarya-alanadi.com.tr olsun');
  });

  it('para adı kapalı ek listesiyle eşleşir: Lira Hanım, Eurosoft, TLS korunur; ekli para adı maskelenir', () => {
    for (const m of ['İletişim Lira Hanım', 'Eurosoft ile çalışıyoruz', 'TLS sertifikası kurulacak']) expect(tutarMaskele(m)).toBe(m);
    for (const m of ['liraya', 'dolara', 'eurodan', 'liralık', 'lirası']) expect(tutarMaskele(`ödeme ${m}`)).toBe(`ödeme ${G}`);
  });

  it('tek başına "bir" finans bağlamı yoksa korunur; finans cümlesinde ve sayı bitişiğinde maskelenir', () => {
    for (const m of ['bir web sitesi istiyor', 'bir de iletişim sayfası ekle', 'bu yüzden teslim gecikti', 'yüz yüze görüşelim',
      'binaya tabela', 'onay bekliyoruz', 'yüzyıl', 'altına logo koy']) {
      expect(tutarMaskele(m)).toBe(m);
    }
    expect(tutarMaskele('Fiyat için bir toplantı')).toBe(`Fiyat için ${G} toplantı`);
    expect(tutarMaskele('bir milyon kullanıcı')).toBe(`${G} kullanıcı`);
    expect(tutarMaskele('Bütçe belli. On beş sayfa')).toBe(`Bütçe belli. ${G} sayfa`);
  });
});

const hizmet = (key: string, ek: object = {}) => ({
  key, type: 'hosting' as const, label: 'Hosting', provider: null as string | null, periodStart: null, periodEnd: null as string | null,
  tutarKurus: null as number | null, paraBirimi: null as string | null, ...ek,
});

describe('Fable 4: "[tutar gizli]" içeren değer kalıcı taslağa girmez', () => {
  it('yamaUygula maskeli yaprak değeri maskeli_deger ile reddeder', () => {
    const onceki = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    onceki['sayfalar'] = { deger: ['Ana sayfa', '5 ürün sayfası'], kaynak: 'kullanici', durum: 'dolu' };
    const metin = 'bir de iletişim sayfası ekle';
    const r = yamaUygula(onceki as unknown as IntakeTaslagi, [
      { alan: 'sayfalar', durum: 'dolu', kanit: metin, deger: ['Ana sayfa', `${G} ürün sayfası`, 'İletişim'] },
      { alan: 'iletisimKisi', durum: 'dolu', kanit: metin, deger: `${G} Hanım` },
      { alan: 'aciklama', durum: 'dolu', kanit: metin, deger: 'Tutar Gizli değil: [TUTAR GIZLI]' },
    ], { kullaniciMetni: metin, sonMesaj: metin, simdiMs: SIMDI });
    expect(r.reddedilenler).toEqual([
      { alan: 'sayfalar', neden: 'maskeli_deger' }, { alan: 'iletisimKisi', neden: 'maskeli_deger' },
      { alan: 'aciklama', neden: 'maskeli_deger' },
    ]);
    expect(r.taslak.sayfalar.deger).toEqual(['Ana sayfa', '5 ürün sayfası']);
    expect(r.taslak.iletisimKisi.durum).toBe('bilinmiyor');
  });

  it('uçtan uca: formdaki liste ve kişi model yeniden yazınca bozulmaz; Lira Hanım isteme aynen girer', async () => {
    const metin = 'bir de iletişim sayfası ekle';
    const { query, oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'sayfalar', durum: 'dolu', kanit: metin, deger: ['Ana sayfa', `${G} ürün sayfası`, 'İletişim'] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: { sayfalar: ['Ana sayfa', '5 ürün sayfası'], iletisimKisi: 'Lira Hanım' } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: metin });
    expect(d.reddedilenler).toContainEqual({ alan: 'sayfalar', neden: 'maskeli_deger' });
    expect(d.taslak.sayfalar.deger).toEqual(['Ana sayfa', '5 ürün sayfası']);
    expect(d.taslak.iletisimKisi.deger).toBe('Lira Hanım');
    expect(taslakJson(String(query.mock.calls[0]?.[0].prompt))['iletisimKisi']?.deger).toBe('Lira Hanım');
  });
});

describe('Fable 5: hizmet satırında aynı anahtar bedelsiz satırda da eşleşir; etiket ve sağlayıcı yerelden', () => {
  const onceki = (...satirlar: ReturnType<typeof hizmet>[]) => {
    const t = structuredClone(bosTaslak()) as unknown as Record<string, unknown>;
    t['yenilenenHizmetler'] = { kaynak: 'kullanici', durum: 'dolu', deger: satirlar };
    return t as unknown as IntakeTaslagi;
  };
  const guncelle = (deger: unknown[]) => [{ alan: 'yenilenenHizmetler', durum: 'dolu' as const, kanit: 'x', deger }];

  it('bedelsiz satır: model etiketi ve sağlayıcısı yerel değeri ezmez', () => {
    const yerel = hizmet('hizmet-1', { label: 'Hosting – Hetzner CX22 (dövizle)', provider: 'Hetzner' });
    const r = hizmetTutarlariniGeriKoy(onceki(yerel), guncelle([hizmet('hizmet-1', { label: 'hosting', provider: 'Başka', periodEnd: '2027-06-01' })]));
    expect(r.reddedilenler).toEqual([]);
    expect(r.guncellemeler[0]?.deger).toEqual([{ ...yerel, periodEnd: '2027-06-01' }]);
  });

  it('bedelli satır: sağlayıcı yerelden korunur; yerelde yoksa modelinki alınır', () => {
    const r = hizmetTutarlariniGeriKoy(
      onceki(hizmet('a', { provider: 'Hetzner', tutarKurus: 100, paraBirimi: 'TRY' }), hizmet('b')),
      guncelle([hizmet('a', { label: 'x', provider: 'Başka' }), hizmet('b', { label: 'y', provider: 'Yeni' })]));
    expect(r.guncellemeler[0]?.deger).toEqual([
      hizmet('a', { provider: 'Hetzner', tutarKurus: 100, paraBirimi: 'TRY' }), hizmet('b', { provider: 'Yeni' }),
    ]);
  });

  it('uçtan uca: formdan girilen bedelsiz hizmetin etiketi sohbet turundan sonra korunur', async () => {
    const metin = 'hosting bitişi 2027-06-01';
    const { oturumlar } = servis(kok, cevap(bos({ guncellemeler: [
      { alan: 'yenilenenHizmetler', durum: 'dolu', kanit: metin, deger: [hizmet('h1', { label: 'hosting', periodEnd: '2027-06-01' })] },
    ] })));
    const { oturumId } = await oturumlar.baslat();
    await oturumlar.yanitla({ oturumId, alanlar: {
      yenilenenHizmetler: [hizmet('hizmet-1', { label: 'Hosting – Hetzner CX22 (dövizle)', provider: 'Hetzner' })],
    } });
    const d = await oturumlar.yanitla({ oturumId, mesaj: metin });
    expect(d.taslak.yenilenenHizmetler.deger).toEqual([
      hizmet('hizmet-1', { label: 'Hosting – Hetzner CX22 (dövizle)', provider: 'Hetzner', periodEnd: '2027-06-01' }),
    ]);
  });
});

describe('canlı 3 ve 10: dönem sonu boş yenilenen hizmet eksik sayılır, hata insan dilinde', () => {
  function kur() {
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
    const f = testKur(kok, fetchFn);
    const o = f.ac();
    kapat.push(() => o.db.kapat());
    return { ...f, ...o };
  }

  it('taslakta eksik alan ve soru; önizleme eksik gösterir; kayda hazırla insan dilinde reddeder', async () => {
    const { kayit } = kur();
    const id = await taslakAc(kayit, { yenilenenHizmetler: [hizmet('hizmet-1', { type: 'domain', label: 'Alan adı' })] });
    const o = kayit.oturumlar.onizle(id);
    expect(o.eksikler).toContain('yenilenenHizmetler');
    expect(o.sorunlar).toContainEqual(expect.objectContaining({ alan: 'yenilenenHizmetler[0]', kod: 'hizmet_donem_sonu_yok' }));
    const hata = await kayit.onayHazirla(secim(id)).then(() => undefined, (e: unknown) => e);
    expect(hata).toMatchObject({ kod: 'onizleme_eksik' });
    const mesaj = (hata as Error).message;
    expect(mesaj).toBe('Kayda hazırlamadan önce tamamlayın: Yenilenen hizmetler (dönem sonu tarihi yok).');
    expect(mesaj).not.toMatch(/onizleme_eksik|[a-z]+_[a-z]+/u);
    expect(eksikAlanlar(kayit.oturumlar.onizle(id).taslak)).toContain('yenilenenHizmetler');
  });

  it('dönem sonu girilince eksik düşer ve kayda hazırlanır', async () => {
    const { kayit } = kur();
    const id = await taslakAc(kayit, { yenilenenHizmetler: [hizmet('hizmet-1', { type: 'domain', label: 'Alan adı', periodEnd: '2027-11-01' })] });
    expect(kayit.oturumlar.onizle(id).eksikler).not.toContain('yenilenenHizmetler');
    await expect(kayit.onayHazirla(secim(id))).resolves.toMatchObject({ asama: 'onay_bekliyor' });
  });
});
