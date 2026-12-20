// Ek iş testlerinin ortak kurulumu: ortak v5 kesiti, test kalibrasyonuyla etkin katalog, Onay kutusu ve sahte
// Showcase defteri. Tutarlar yalnız test kalibrasyonudur (`test/fiyat/ortak.ts`).
import type { EkIsMetodu } from '@ofis/contracts';
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { FiyatKartTaramasi } from '../../src/ekis/kartlar.js';
import { ekIsMetotlariKaydet } from '../../src/ekis/rpc.js';
import { EkIsServisi, type EkIsCikarimi, type EkIsServisSecenekleri } from '../../src/ekis/servis.js';
import { FiyatKartYazimi } from '../../src/ekis/yazim.js';
import { FiyatServisi } from '../../src/fiyat/servis.js';
import { IpcHatasi, type IstekBaglami, type Isleyici, type MetotSecenekleri } from '../../src/ipc/tipler.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { MusteriBagServisi } from '../../src/musteri/bagServis.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { OneriHatasi, OneriServisi } from '../../src/oneri/servis.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import type { DefterSonuc, DefterYazmaIstemcisi } from '../../src/showcase/defterYazma.js';
import { ShowcaseKesitSemasi, type ShowcaseKesit } from '../../src/showcase/kesitSemasi.js';
import { testKatalogu } from '../fiyat/ortak.js';
import { dbKur } from '../musteri/ortak.js';
import { anlik } from '../oneri/ortak.js';

export const MUSTERI = '11111111-1111-4111-8111-111111111111';
export const BASKA = '22222222-2222-4222-8222-222222222222';
export const ANA = '66666666-6666-4666-8666-666666666666';
export const EK = '00000000-0000-4000-8000-00000000006e';
export const HEDEF = 'https://showcase.example';
/** 2026-11-25 12:00 İstanbul. */
export const AN = Date.parse('2026-11-25T09:00:00.000Z');

type Ham = Record<string, unknown> & { proposals: Record<string, unknown>[]; payments: Record<string, unknown>[] };

export function fixture<T>(yol: string): T {
  return JSON.parse(readFileSync(new URL(yol, import.meta.url), 'utf8')) as T;
}

/** Ortak v5 kesiti; `degistir` ham JSON'u düzenler, sayılar yeniden yazılır. */
export function v5Kesit(degistir: (k: Ham) => void = () => undefined): ShowcaseKesit {
  const k = fixture<Ham & { customers: unknown[]; services: unknown[]; invoices: unknown[] }>('../musteri/fixtures/kesit-ornek-v5.json');
  degistir(k);
  k['counts'] = { customers: k.customers.length, services: k.services.length, payments: k.payments.length,
    proposals: k.proposals.length, invoices: k.invoices.length };
  return ShowcaseKesitSemasi.parse(k);
}

export async function kod(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (hata) {
    if (hata instanceof IpcHatasi || hata instanceof OneriHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

export interface EkIsKurulumu {
  db: Db;
  musteri: MusteriDepo;
  fiyat: FiyatServisi;
  oneri: OneriServisi;
  yazim: FiyatKartYazimi;
  servis: EkIsServisi;
  tarama: FiyatKartTaramasi;
  olaylar: unknown[];
  /** Sahte defter yanıt kuyruğu (boşsa `ok` + boş makbuz). */
  yanitlar: DefterSonuc<unknown>[];
  teklifTaslak: ReturnType<typeof vi.fn<DefterYazmaIstemcisi['teklifTaslak']>>;
  teklifTaksit: ReturnType<typeof vi.fn<DefterYazmaIstemcisi['teklifTaksit']>>;
  uygulayici: OneriUygulayici;
}

export function kur(s: {
  kesit?: ShowcaseKesit; katalog?: boolean; cikarim?: EkIsCikarimi | null; bakim?: EkIsServisSecenekleri['bakim'];
  /** Taksit kartı bayrağı; mevcut taksit testleri açık bayrakla koşar. */
  taksitAcik?: boolean;
} = {}): EkIsKurulumu {
  const db = dbKur();
  const musteri = new MusteriDepo(db);
  musteri.kesitUygula(s.kesit ?? v5Kesit(), HEDEF, AN);
  const fiyat = new FiyatServisi(musteri, () => true, () => AN);
  if (s.katalog !== false) {
    fiyat.depo.oneriYaz({ katalog: testKatalogu(), kaynak: 'kalibrasyon', dayanak: null, approvalId: null, simdi: AN });
    fiyat.depo.onayla(1, AN);
  }
  const yazim = new FiyatKartYazimi(fiyat, musteri, () => AN, s.bakim ?? (() => null), s.taksitAcik ?? true);
  const bag = new BagDepo(db);
  const olaylar: unknown[] = [];
  const oneri = new OneriServisi({
    db, bag, coolify: () => ({ ipler: new Set<string>(), uygulamalar: [] }), kasaFqdnleri: () => [], saat: () => AN,
    kesif: { anlik: () => anlik(null, null), dnsSon: () => null }, adaylar: () => [],
    yazici: { yaz: (o) => { olaylar.push(o); } }, reddedildi: (satir) => { yazim.reddedildi(satir); },
  });
  const servis = new EkIsServisi({
    musteri, fiyat, oneri, bakim: s.bakim ?? (() => null), cikarim: s.cikarim ?? null, saat: () => AN,
    kimlik: { musteriler: () => musteri.musteriler(), baglar: () => bag.hepsi(), projeler: () => [], repolar: () => [] },
  });
  const tarama = new FiyatKartTaramasi(fiyat, musteri, oneri, () => AN, s.taksitAcik ?? true);
  const yanitlar: DefterSonuc<unknown>[] = [];
  const sonraki = async <T>(): Promise<DefterSonuc<T>> => (yanitlar.shift() ?? { ok: true, veri: {} }) as DefterSonuc<T>;
  const teklifTaslak = vi.fn<DefterYazmaIstemcisi['teklifTaslak']>(() => sonraki());
  const teklifTaksit = vi.fn<DefterYazmaIstemcisi['teklifTaksit']>(() => sonraki());
  const uygulayici = new OneriUygulayici({
    db, servis: oneri, bag: new MusteriBagServisi({ db, musteriVar: () => true, saat: () => AN }), esitle: vi.fn(), saat: () => AN,
    defter: { hedef: () => HEDEF, bitis: vi.fn(), hizmetGuncelle: vi.fn(), teklifTaslak, teklifTaksit },
    fiyat: () => yazim, yansimaHedefi: () => HEDEF, configOzeti: () => 'cfg-1',
  });
  return { db, musteri, fiyat, oneri, yazim, servis, tarama, olaylar, yanitlar, teklifTaslak, teklifTaksit, uygulayici };
}

/** Yeni sayfa (basit) × 2: test kataloğunda birim 400.000 kuruş, öneri 800.000. */
export const IKI_SAYFA = [{ kalem: 'yeni_sayfa' as const, adet: 2, karmasiklik: 'basit' as const }];

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

/** `ekIs.*` kaydı; çağrı kayıtlı sonuç şemasından geçer. */
export function rpcKur(servis: EkIsServisi, kayitModu = { acik: false }) {
  const kayitlar = new Map<EkIsMetodu, { isleyici: Isleyici; secenek: MetotSecenekleri | undefined }>();
  ekIsMetotlariKaydet({ kayitModu, metotKaydet: (ad, isleyici, secenek) => { kayitlar.set(ad, { isleyici, secenek }); } }, servis);
  const cagir = async (ad: EkIsMetodu, params: unknown): Promise<unknown> => {
    const k = kayitlar.get(ad);
    if (!k?.secenek?.sonuc) throw new Error('RPC kayıtlı değil');
    return k.secenek.sonuc.sema.parse(await k.isleyici(params, baglam));
  };
  return { kayitlar, cagir };
}
