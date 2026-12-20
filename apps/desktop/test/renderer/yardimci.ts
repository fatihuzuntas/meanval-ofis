// Renderer testleri için sahte köprü ve bağlam. Ağ yok; yalnız bellek içi sahte host.
import { createElement, type ReactElement } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { INTAKE_ALAN_ADLARI, type IntakeTaslagi, type KayitliOlay, type TerminalCercevesi } from '@ofis/contracts';
import type { BaglantiDurumu, CagriSonucu, OfisKoprusu } from '../../src/ortak/kopru.js';
import type { XtermYuzeyi } from '../../src/renderer/sekmeler/terminal/xtermBagla.js';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { TUMU, VARSAYILAN_KURUMLAR } from '../../src/renderer/ortak/kurumlar.js';

/** Varsayılan kurumlar (meanval, kisisel) + testlerin kullandığı örnek iş kurumları (kodda paketli değil). */
const TEST_KURUMLARI = [
  ...VARSAYILAN_KURUMLAR,
  { id: 'ark', ad: 'ARK', renk: '#27AE60' },
  { id: 'selvi', ad: 'Selvi', renk: '#F2994A' },
  { id: 'atlas', ad: 'Atlas', renk: '#9B51E0' },
];

const BOS_PARA = { TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 };
/** Eşitlenmemiş yansıma: Finans "Tüm kayıtlar" boş durumu. */
const BOS_DOKUM = {
  gizli: false, durum: 'erisim_yok', kesitAt: null, cekildiAt: null, nesil: 0, sonHata: null,
  alacaklar: [], alacakToplamAdedi: 0, gecikmisAdedi: 0, acikToplam: BOS_PARA, gecikmisToplam: BOS_PARA,
  yenilemeler: [], yenilemeToplamAdedi: 0, tahsilatlar: [], tahsilatToplamAdedi: 0,
};

export class SahteHata extends Error {
  constructor(readonly kod: string, mesaj: string) {
    super(mesaj);
  }
}

export type Isleyici = (params: unknown) => unknown | Promise<unknown>;

export interface SahteKopru extends OfisKoprusu {
  readonly cagrilar: { method: string; params: unknown }[];
  readonly acilanUrller: string[];
  readonly acilanBaglantilar: { projeId: string; tur: string }[];
  readonly uzaktanAcilanlar: string[];
  terminalUzaktanAcilanlar: number;
  /** `terminalUzaktanAc` ile gelen adresler (adressiz çağrıda undefined). */
  readonly terminalUzaktanAdresleri: (string | undefined)[];
  modRev: number;
  isleyiciler: Record<string, Isleyici>;
  olayGonder(olay: KayitliOlay, modRev?: number): void;
  baglantiGonder(durum: BaglantiDurumu): void;
  /** Gömülü terminal itme çerçevesi (preload `terminalDinle` karşılığı). */
  terminalGonder(c: TerminalCercevesi): void;
  /** Sürükle-bırak dosya yolu (preload `dosyaYolu`); varsayılan boş. */
  dosyaYollari: Map<File, string>;
}

export function sahteKopru(isleyiciler: Record<string, Isleyici> = {}): SahteKopru {
  const olayCb = new Set<(o: KayitliOlay, m: number) => void>();
  const baglantiCb = new Set<(d: BaglantiDurumu) => void>();
  const terminalCb = new Set<(c: TerminalCercevesi) => void>();
  const kopru: SahteKopru = {
    cagrilar: [],
    acilanUrller: [],
    acilanBaglantilar: [],
    uzaktanAcilanlar: [],
    terminalUzaktanAcilanlar: 0,
    terminalUzaktanAdresleri: [],
    modRev: 0,
    isleyiciler: { 'musteri.finansDokumu': () => BOS_DOKUM, 'kesif.liste': () => ({ gizli: false, observedAt: null, taraniyor: false, uyariEsigiGun: 45, bootstrapTarihi: '2026-01-01', alanlar: [] }), ...isleyiciler },
    async cagir(method, params): Promise<CagriSonucu> {
      kopru.cagrilar.push({ method, params });
      const isle = kopru.isleyiciler[method];
      const modRev = kopru.modRev;
      if (isle === undefined) return { ok: false, hata: { kod: 'bilinmeyen_metod', mesaj: `sahte host: ${method}` }, modRev };
      try {
        return { ok: true, result: await isle(params), modRev };
      } catch (e) {
        if (e instanceof SahteHata) return { ok: false, hata: { kod: e.kod, mesaj: e.message }, modRev };
        throw e;
      }
    },
    abone(_after, cb) {
      olayCb.add(cb);
      return () => void olayCb.delete(cb);
    },
    baglanti(cb) {
      baglantiCb.add(cb);
      cb({ durum: 'bagli', hostVersion: '0.0.0', protocolVersion: 1 });
      return () => void baglantiCb.delete(cb);
    },
    yenidenBaglan: () => Promise.resolve(),
    async googleGirisAc(url) {
      if (!url.startsWith('https://accounts.google.com/')) {
        return { ok: false, hata: { kod: 'url_reddedildi', mesaj: 'Yalnız https://accounts.google.com/ adresine izin verilir' } };
      }
      kopru.acilanUrller.push(url);
      return { ok: true };
    },
    async projeBaglantiAc(projeId, tur) {
      kopru.acilanBaglantilar.push({ projeId, tur });
      return { ok: true };
    },
    async terminalUzaktanAc(adres) {
      kopru.terminalUzaktanAcilanlar += 1;
      kopru.terminalUzaktanAdresleri.push(adres);
      return { ok: true };
    },
    async uzaktanAc(kosuId) {
      kopru.uzaktanAcilanlar.push(kosuId);
      return { ok: true };
    },
    olayGonder(olay, modRev = kopru.modRev) {
      for (const cb of olayCb) cb(olay, modRev);
    },
    baglantiGonder(durum) {
      for (const cb of baglantiCb) cb(durum);
    },
    terminalDinle(cb) {
      terminalCb.add(cb);
      return () => void terminalCb.delete(cb);
    },
    terminalGonder(c) {
      for (const cb of terminalCb) cb(c);
    },
    dosyaYollari: new Map(),
    dosyaYolu(f) {
      return kopru.dosyaYollari.get(f) ?? '';
    },
  };
  return kopru;
}

export interface OfisKurulumu {
  kopru: SahteKopru;
  kayitModu?: boolean;
  /** Mod revizyonu doğrulandı mı (verilmezse bağlamda yok). */
  modDogrulandi?: boolean;
  kurum?: string;
  secKurum?: (id: string) => void;
}

export function ofisIle(ui: ReactElement, k: OfisKurulumu) {
  const istemci = new RpcIstemcisi(k.kopru);
  const olaylar = new OlayDeposu();
  const baglam: OfisBaglami = {
    istemci, olaylar, kayitModu: k.kayitModu ?? false, kurum: k.kurum ?? TUMU,
    kurumlar: TEST_KURUMLARI, secKurum: k.secKurum ?? (() => undefined), kurumBildir: () => undefined,
    ...(k.modDogrulandi === undefined ? {} : { modDogrulandi: k.modDogrulandi }),
  };
  const sonuc = render(createElement(OfisBaglamiNesnesi.Provider, { value: baglam }, ui));
  return { ...sonuc, istemci, olaylar };
}

// --- Veri fabrikaları ---

export function bosTaslak(): IntakeTaslagi {
  return Object.fromEntries(
    INTAKE_ALAN_ADLARI.map((ad) => [ad, { deger: null, kaynak: 'cikarim', durum: 'bilinmiyor' }]),
  ) as unknown as IntakeTaslagi;
}

export function doluTaslak(): IntakeTaslagi {
  const t = bosTaslak() as unknown as Record<string, { deger: unknown; kaynak: string; durum: string }>;
  t['musteriAd'] = { deger: 'Ayşe Yılmaz', kaynak: 'kullanici', durum: 'dolu' };
  t['firma'] = { deger: 'Örnek Tekstil', kaynak: 'kullanici', durum: 'dolu' };
  t['fiyat'] = { deger: { tutarKurus: 1500000, paraBirimi: 'TRY' }, kaynak: 'kullanici', durum: 'dolu' };
  return t as unknown as IntakeTaslagi;
}

export function durumYaniti(oturumId = 'oturum-1', taslak: IntakeTaslagi = bosTaslak()) {
  return {
    oturumId, mod: 'model', taslak, ozet: 'Taslak başladı.', sorular: [], sorunlar: [],
    reddedilenler: [], tarihCevirileri: [],
  };
}

export function onizlemeYaniti(taslak: IntakeTaslagi = doluTaslak()) {
  return { oturumId: 'oturum-1', taslak, sorunlar: [], eksikler: [], kabulTamam: true, hash: 'h', satirlar: ['Fiyat: 15.000 TL'] };
}

export function kayitYaniti(uzanti: Record<string, unknown> = {}) {
  return {
    oturumId: 'oturum-1', revizyon: 1, asama: 'onay_bekliyor', tekrar: false, kurulum: 'yok',
    kart: { hash: 'a'.repeat(43), onayId: crypto.randomUUID(), etkiler: ['db.canli'], niyet: 'is_kabul' },
    ...uzanti,
  };
}

let olayNo = 0;
export function olay(type: string, ek: Record<string, unknown> = {}): KayitliOlay {
  olayNo += 1;
  return { id: olayNo, ts: 1_700_000_000_000 + olayNo * 1000, type, ...ek } as unknown as KayitliOlay;
}

/**
 * Host tarafında kayıt modu geçişi (K1: arayüzde düğme yok). Çağıran önce sahte `ofis.durum`'u yeni moda çevirir;
 * revizyon artar, yeni revizyonlu olay kabuğu yeniden doğrulatır ve doğrulama bitene kadar beklenir.
 */
export async function hostModGecisi(kopru: SahteKopru): Promise<void> {
  const durumCagrisi = () => kopru.cagrilar.filter((c) => c.method === 'ofis.durum').length;
  const onceki = durumCagrisi();
  kopru.modRev += 1;
  act(() => kopru.olayGonder(olay('gorev.olustu', { gorevId: 'mod', calisanId: 'mod' })));
  await waitFor(() => expect(durumCagrisi()).toBeGreaterThan(onceki));
  await waitFor(() => expect(screen.queryByText('Kayıt modu doğrulanıyor…')).toBeNull());
}

/** Gömülü terminal testleri için xterm yerine bellek içi yüzey. */
export interface SahteYuzey extends XtermYuzeyi {
  yazilanlar: { metin: string; bitti: () => void }[];
  sifirlama: number;
  yapistirilan: string[];
  girdiVer(v: string): void;
}

export function sahteYuzey(): SahteYuzey {
  let cb: ((v: string) => void) | null = null;
  const y: SahteYuzey = {
    yazilanlar: [], sifirlama: 0, yapistirilan: [],
    yaz: (bayt, bitti) => { y.yazilanlar.push({ metin: new TextDecoder().decode(bayt), bitti }); },
    sifirla: () => { y.sifirlama += 1; },
    odakla: () => undefined,
    yapistir: (m) => { y.yapistirilan.push(m); },
    girdiDinle: (f) => { cb = f; return () => { cb = null; }; },
    sigdir: () => ({ cols: 100, rows: 30 }),
    birak: () => undefined,
    girdiVer: (v) => cb?.(v),
  };
  return y;
}
