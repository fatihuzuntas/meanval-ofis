// Pencere kapanınca uygulama yaşar, tray menüsü ve kayıt modu (v4 §27.0, §28.4; S11 açık 1).
// Electron'suz mantık testi; gerçek tray + pencere kapalı bildirimi için elle duman notu en altta.
import { describe, expect, it, vi } from 'vitest';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';
import type { HostVekili } from '../src/main/hostVekili.js';
import type { BildirimKapisi, MiniOlaylar, YerelGirdi, YerelOlaylar } from '../src/main/bildirimMantik.js';
import {
  trayEylemiUygula, trayMenusu, TRAY_ARACI_IPUCU, UygulamaYasami, uyanincaYenidenBaglan, type TrayIslemleri,
} from '../src/main/yasam.js';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  Notification: { isSupported: () => true },
  session: { fromPartition: vi.fn() },
}));
const { bildirimKur } = await import('../src/main/bildirim.js');

const KANARYA = 'KANARYA-ILAC-7f3a';

describe('UygulamaYasami', () => {
  it('çıkış istenmediyse son pencere kapanınca uygulama çıkmaz; çıkış başlayınca çıkar', () => {
    const y = new UygulamaYasami();
    expect(y.tumPencerelerKapandi()).toBe(false);
    expect(y.tumPencerelerKapandi()).toBe(false);
    y.cikisBasladi();
    expect(y.cikiyor).toBe(true);
    expect(y.tumPencerelerKapandi()).toBe(true);
  });

  it('uyanincaYenidenBaglan yalnız kopuk/hatalı soketi geri çekilme beklemeden hemen bağlar', () => {
    const kopuk = { durum: { durum: 'kopuk', neden: 'baglanti_koptu', sonrakiDenemeMs: 5000 } as BaglantiDurumu, yenidenBaglan: vi.fn() };
    const terminal = { baglanmayaCalis: vi.fn() };
    uyanincaYenidenBaglan(kopuk, terminal);
    expect(kopuk.yenidenBaglan).toHaveBeenCalledTimes(1);
    expect(terminal.baglanmayaCalis).toHaveBeenCalledTimes(1);

    const hatali = { durum: { durum: 'hata', kod: 'x', mesaj: 'm' } as BaglantiDurumu, yenidenBaglan: vi.fn() };
    uyanincaYenidenBaglan(hatali, terminal);
    expect(hatali.yenidenBaglan).toHaveBeenCalledTimes(1);

    const bagli = { durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 } as BaglantiDurumu, yenidenBaglan: vi.fn() };
    uyanincaYenidenBaglan(bagli, terminal);
    expect(bagli.yenidenBaglan).not.toHaveBeenCalled();
    expect(terminal.baglanmayaCalis).toHaveBeenCalledTimes(3);
  });
});

describe('tray menüsü', () => {
  it('Aç, oturum açılışı (işaretli durumuyla) ve Çık; destek yoksa oturum satırı yok', () => {
    expect(trayMenusu({ oturumAcilisi: false })).toEqual([
      { tur: 'oge', etiket: "Ofis'i aç", eylem: 'ac' },
      { tur: 'ayirac' },
      { tur: 'onay', etiket: 'Oturum açılışında başlat', eylem: 'oturumAcilisi', isaretli: false },
      { tur: 'ayirac' },
      { tur: 'oge', etiket: 'Çık', eylem: 'cik' },
    ]);
    const acik = trayMenusu({ oturumAcilisi: true }).find((o) => o.tur === 'onay');
    expect(acik).toMatchObject({ isaretli: true });
    expect(trayMenusu({ oturumAcilisi: null }).some((o) => o.tur === 'onay')).toBe(false);
  });

  it('menü ve ipucu sabittir: kişisel içerik (kanarya) yapısal olarak giremez', () => {
    // Menü yalnız `oturumAcilisi` alır; host verisi parametre değildir. Çıktı iki durumda da aynı sabit etiketlerdir.
    const metin = JSON.stringify([trayMenusu({ oturumAcilisi: true }), trayMenusu({ oturumAcilisi: null }), TRAY_ARACI_IPUCU]);
    expect(metin).not.toContain(KANARYA);
    expect(metin).not.toMatch(/ilaç adı|doz|tutar/i);
    // Tray kayıt modunu bilmez; tam ekran kayıtta da görünür, bu yüzden kurum adı taşımaz (F5).
    expect(TRAY_ARACI_IPUCU).toBe('Ofis');
    expect(metin).not.toMatch(/Meanval/i);
  });

  it('eylemler işleyicilere gider; oturum açılışı yeni işaret değeriyle', () => {
    const i: TrayIslemleri = { ac: vi.fn(), cik: vi.fn(), oturumAcilisiAyarla: vi.fn() };
    trayEylemiUygula('ac', undefined, i);
    trayEylemiUygula('oturumAcilisi', true, i);
    trayEylemiUygula('oturumAcilisi', undefined, i);
    trayEylemiUygula('cik', undefined, i);
    expect(i.ac).toHaveBeenCalledTimes(1);
    expect(i.oturumAcilisiAyarla).toHaveBeenCalledTimes(1);
    expect(i.oturumAcilisiAyarla).toHaveBeenCalledWith(true);
    expect(i.cik).toHaveBeenCalledTimes(1);
  });
});

function sahteKapi() {
  const yerel: Array<{ girdi: YerelGirdi; olaylar: YerelOlaylar; kapandi: boolean }> = [];
  const mini: Array<{ girdi: YerelGirdi; olaylar: MiniOlaylar; kapandi: boolean }> = [];
  const kapi: BildirimKapisi = {
    destek: () => ({ bildirim: true, eylemDugmesi: true }),
    yerelGoster: (girdi, olaylar) => {
      const k = { girdi, olaylar, kapandi: false };
      yerel.push(k);
      return { kapat: () => void (k.kapandi = true) };
    },
    miniPencere: (girdi, olaylar) => {
      const k = { girdi, olaylar, kapandi: false };
      mini.push(k);
      return { kapat: () => void (k.kapandi = true) };
    },
  };
  return { kapi, yerel, mini };
}

function sahteVekil() {
  const durumFn: Array<(d: BaglantiDurumu) => void> = [];
  const cerceveFn: Array<(c: Record<string, unknown>) => void> = [];
  const modFn: Array<() => void> = [];
  const cagir = vi.fn(async () => ({ result: { abone: true }, modRev: 0 }));
  const vekili = {
    cagir,
    durumDinle: (fn: (d: BaglantiDurumu) => void) => {
      durumFn.push(fn);
      fn({ durum: 'bagli', hostVersion: '0.0.0', protocolVersion: 1 });
      return () => void durumFn.splice(durumFn.indexOf(fn), 1);
    },
    mainCercevesiDinle: (fn: (c: Record<string, unknown>) => void) => {
      cerceveFn.push(fn);
      return () => void cerceveFn.splice(cerceveFn.indexOf(fn), 1);
    },
    modGecisiDinle: (fn: () => void) => {
      modFn.push(fn);
      return () => void modFn.splice(modFn.indexOf(fn), 1);
    },
  } as unknown as HostVekili;
  return {
    vekili, cagir,
    cerceve: (c: Record<string, unknown>) => cerceveFn.forEach((fn) => fn(c)),
    modGecisi: () => modFn.forEach((fn) => fn()),
  };
}

const bosalt = (): Promise<void> => new Promise((coz) => setImmediate(coz));

describe('pencere kapalıyken bildirim yolu', () => {
  it('son pencere kapanınca (çıkış yok) bildirim kanalı yaşar: çerçeve gösterilir, Aldım host\'a gider', async () => {
    const yasam = new UygulamaYasami();
    const { kapi, yerel } = sahteKapi();
    const v = sahteVekil();
    const birak = bildirimKur({ vekili: v.vekili, gunluk: () => undefined, kapi });
    await bosalt();
    expect(v.cagir).toHaveBeenCalledWith('bildirim.abone', {});

    // Pencere yok: `window-all-closed` çıkışa yol açmaz, kanal ve abonelik yerinde.
    expect(yasam.tumPencerelerKapandi()).toBe(false);
    v.cerceve({ tur: 'bildirim.mac', yuk: { outboxId: 'o1', tur: 'hatirlatma', dilim: 'sabah', eylemler: ['aldim', 'ertele'] } });
    expect(yerel).toHaveLength(1);
    expect(yerel[0]?.girdi.govde).toBe('Hatırlatma · Sabah');
    yerel[0]?.olaylar.eylem('aldim');
    await bosalt();
    expect(v.cagir).toHaveBeenCalledWith('bildirim.macSonuc', { outboxId: 'o1', gosterildi: true });
    expect(v.cagir).toHaveBeenCalledWith('bildirim.macSonuc', { outboxId: 'o1', yanit: 'aldim' });
    birak();
  });

  it('kayıt modu geçişinde adlı (macBildirimdeAd) bildirim ve mini pencere kapanır; tray yine kanaryasız', async () => {
    const { kapi, yerel, mini } = sahteKapi();
    const v = sahteVekil();
    const birak = bildirimKur({ vekili: v.vekili, gunluk: () => undefined, kapi });
    await bosalt();
    v.cerceve({ tur: 'bildirim.mac', yuk: { outboxId: 'o2', tur: 'hatirlatma', dilim: 'sabah', ad: KANARYA, eylemler: ['aldim', 'ertele'] } });
    yerel[0]?.olaylar.tiklandi();
    expect(yerel[0]?.girdi.govde).toContain(KANARYA);
    expect(mini).toHaveLength(1);
    v.modGecisi();
    // Görünür bildirimlerde kanarya 0: ikisi de kapatıldı.
    expect([...yerel, ...mini].every((k) => k.kapandi)).toBe(true);
    expect(JSON.stringify(trayMenusu({ oturumAcilisi: false }))).not.toContain(KANARYA);
    birak();
  });
});

// Elle duman (Electron gerektirir; CI'da çalışmaz):
//  1. `pnpm --filter @ofis/desktop paket`, uygulamayı aç; menü çubuğunda simge görünür.
//  2. Pencereyi kapat (kırmızı düğme): uygulama ve simge yaşar; Dock simgesine tıklayınca pencere döner.
//  3. `OFIS_DENEME_BILDIRIMI=1` ile aç, pencereyi kapat: deneme bildirimi yine gelir (izin verildiyse).
//  4. Tray → "Çık": süreç kapanır. ⌘Q de kapatır. "Oturum açılışında başlat" işaretini kullanıcı elle açar.
