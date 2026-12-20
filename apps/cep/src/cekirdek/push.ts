// Web Push: abonelik (VAPID → pushManager → röle + E2E push.abone) ve service worker'ın saf mantığı.
// Bu modül service worker'a da derlenir: DOM'a özgü global kullanmaz, tarayıcı yüzeyi enjekte edilir.
import {
  b64d,
  b64e,
  bitisHesapla,
  kimlikUret,
  PushDuzMetinSemasi,
  PushErteleYanitiSemasi,
  ROLE_YOLLARI,
  TamamYanitiSemasi,
  VapidYanitiSemasi,
  type PushDuzMetin,
} from '@ofis/mobil-protokol';
import type { BekleyenErteleme, CepDepo } from './depo.js';
import type { GidenKutusu } from './gidenKutusu.js';
import { roleHatasiMi, type RoleHttp } from './roleIstemci.js';

/** SW önbelleğine alınabilir mi: yalnız aynı köken GET; `/v1/*` (röle API'si) ve sw.js asla. */
export function swOnbellekUygunMu(url: URL, yontem: string, koken: string): boolean {
  if (yontem !== 'GET' || url.origin !== koken) return false;
  return !url.pathname.startsWith('/v1/') && url.pathname !== '/v1' && url.pathname !== '/sw.js';
}

/** Push düz metnini doğrular; geçersizse null (SW nötr yedek bildirimi gösterir). */
export function pushYukuCoz(ham: unknown): PushDuzMetin | null {
  const s = PushDuzMetinSemasi.safeParse(ham);
  return s.success ? s.data : null;
}

export type BildirimVerisi = {
  pushId: string | null;
  tur: PushDuzMetin['tur'] | 'bilinmiyor';
  fireId?: string;
  tabanRevizyon?: number;
};

export type BildirimEylemi = { action: 'aldim' | 'ertele'; title: string };

export type BildirimSecenekleri = {
  body: string;
  tag: string;
  data: BildirimVerisi;
  icon: string;
  badge: string;
  timestamp: number;
  actions?: BildirimEylemi[];
  requireInteraction?: boolean;
};

const EYLEM_ADI: Readonly<Record<'aldim' | 'ertele', string>> = { aldim: 'Aldım', ertele: 'Ertele' };
const SIMGE = '/simge-192.png';

/**
 * Bildirim başlığı ve seçenekleri. Metin her zaman nötrdür: ilaç bildirimi başlığı sabit "Hatırlatma";
 * gövde Mac'in ürettiği nötr metindir (ilaç adı, doz, takvim başlığı, tutar hiçbir zaman taşınmaz).
 */
export function bildirimSecenekleri(p: PushDuzMetin): { baslik: string; secenekler: BildirimSecenekleri } {
  const baslik = p.tur === 'ilac' ? 'Hatırlatma' : p.baslik.trim() === '' ? 'Meanval' : p.baslik;
  const data: BildirimVerisi = { pushId: p.pushId, tur: p.tur };
  if (p.fireId !== undefined) data.fireId = p.fireId;
  if (p.tabanRevizyon !== undefined) data.tabanRevizyon = p.tabanRevizyon;
  const secenekler: BildirimSecenekleri = {
    body: p.govde,
    tag: p.etiket === '' ? p.pushId : p.etiket,
    data,
    icon: SIMGE,
    badge: SIMGE,
    timestamp: p.zaman,
  };
  const eylemler = p.fireId !== undefined && p.tabanRevizyon !== undefined ? (p.eylemler ?? []) : [];
  if (eylemler.length > 0) {
    secenekler.actions = eylemler.map((e) => ({ action: e, title: EYLEM_ADI[e] }));
    secenekler.requireInteraction = p.tur === 'ilac';
  }
  return { baslik, secenekler };
}

/** Doğrulanamayan push için nötr yedek bildirim (Chrome her push'ta görünür bildirim ister). */
export function yedekBildirim(): { baslik: string; secenekler: BildirimSecenekleri } {
  return {
    baslik: 'Meanval',
    secenekler: { body: 'Yeni bildirim', tag: 'meanval-cep', data: { pushId: null, tur: 'bilinmiyor' }, icon: SIMGE, badge: SIMGE, timestamp: 0 },
  };
}

export function bildirimVerisiOku(ham: unknown): BildirimVerisi | null {
  if (typeof ham !== 'object' || ham === null) return null;
  const v = ham as Record<string, unknown>;
  if (typeof v['pushId'] !== 'string' && v['pushId'] !== null) return null;
  const veri: BildirimVerisi = { pushId: v['pushId'] as string | null, tur: 'bilinmiyor' };
  const tur = PushDuzMetinSemasi.shape.tur.safeParse(v['tur']);
  if (tur.success) veri.tur = tur.data;
  if (typeof v['fireId'] === 'string') veri.fireId = v['fireId'];
  if (typeof v['tabanRevizyon'] === 'number') veri.tabanRevizyon = v['tabanRevizyon'];
  return veri;
}

export type HatirlatmaEylemBagimliliklari = {
  depo: CepDepo;
  giden: GidenKutusu;
  saat: () => number;
};

/**
 * Hatırlatma eylemi → `hatirlatma.eylem` zarfı. FireId için en yüksek taban saklanır,
 * `adim` bu cihazdan önceki ertele sayısıdır ve ertele ise aynı IndexedDB işleminde artar.
 */
export async function hatirlatmaEylemiGonder(
  g: { fireId: string; tabanRevizyon: number; eylem: 'aldim' | 'ertele' | 'atla'; islemId?: string; eylemAni?: number },
  d: HatirlatmaEylemBagimliliklari,
): Promise<string> {
  const islemId = g.islemId ?? kimlikUret();
  const eylemAni = g.eylemAni ?? d.saat();
  await ertelemeSirasi(async () => {
    const { taban, adim } = await d.depo.adimKullan(g.fireId, g.tabanRevizyon, g.eylem === 'ertele');
    await d.giden.ekle({
      tur: 'hatirlatma.eylem', islemId, fireId: g.fireId,
      tabanRevizyon: taban, adim: Math.min(adim, 20), eylem: g.eylem, eylemAni,
    });
  });
  return islemId;
}

export const GIDEN_SYNC_ETIKETI = 'giden';
const PUSH_ISTEK_MS = 5_000;

export async function arkaPlanEsitle(kayit: object | null, etiket = GIDEN_SYNC_ETIKETI): Promise<void> {
  const sync = (kayit as { sync?: { register(etiket: string): Promise<void> } } | null)?.sync;
  await sync?.register(etiket).catch(() => undefined);
}

type ErtelemeBagimliliklari = HatirlatmaEylemBagimliliklari & { http: RoleHttp };

async function roleErtele(k: BekleyenErteleme, http: RoleHttp): Promise<boolean> {
  try {
    // Röle yalnız pushId alır; işlem kimliği yerel kayıt ve zarf için korunur.
    await http.json('POST', ROLE_YOLLARI.pushErtele, PushErteleYanitiSemasi, {
      govde: { pushId: k.pushId }, signal: AbortSignal.timeout(PUSH_ISTEK_MS),
    });
    return true;
  } catch (h) {
    return roleHatasiMi(h) && ['push_oge_yok', 'gecersiz_istek', 'cihaz_iptal', 'cihaz_yok'].includes(h.kod);
  }
}

async function erteleIsteginiIsle(k: BekleyenErteleme, d: ErtelemeBagimliliklari): Promise<boolean> {
  if (d.saat() >= bitisHesapla('kisisel', k.istendi)) {
    await d.depo.ertelemeSil(k.islemId);
    return false;
  }
  const roleBekliyor = k.roleBekliyor && !(await roleErtele(k, d.http));
  if (k.roleBekliyor && !roleBekliyor) await d.depo.ertelemeYaz({ ...k, roleBekliyor });
  if (await d.depo.gidenAl(k.islemId) === null) {
    await d.giden.ekle({
      tur: 'hatirlatma.eylem', islemId: k.islemId, fireId: k.fireId,
      tabanRevizyon: k.tabanRevizyon, adim: Math.min(k.adim, 20), eylem: 'ertele', eylemAni: k.istendi,
    });
  }
  if (!roleBekliyor) await d.depo.ertelemeSil(k.islemId);
  return roleBekliyor;
}

let ertelemeZinciri: Promise<unknown> = Promise.resolve();

function ertelemeSirasi<T>(fn: () => Promise<T>): Promise<T> {
  const kilitler = globalThis.navigator?.locks;
  if (kilitler !== undefined) return kilitler.request('meanval-cep-erteleme', fn);
  const sonuc = ertelemeZinciri.then(fn, fn);
  ertelemeZinciri = sonuc;
  return sonuc;
}

export function ertelemeleriYenidenDene(d: ErtelemeBagimliliklari): Promise<boolean> {
  return ertelemeSirasi(async () => {
    let bekliyor = false;
    const kayitlar = (await d.depo.ertelemeListe()).sort((a, b) => a.istendi - b.istendi);
    for (const kayit of kayitlar) if (await erteleIsteginiIsle(kayit, d)) bekliyor = true;
    return bekliyor;
  });
}

/** Bildirim eylemi: önce röle ertelemesi, ardından Mac'e gidecek zarf. */
export async function bildirimEylemiIsle(
  eylem: string,
  veri: BildirimVerisi,
  d: ErtelemeBagimliliklari,
): Promise<'gonderildi' | 'yok_sayildi'> {
  if (eylem !== 'aldim' && eylem !== 'ertele') return 'yok_sayildi';
  if (veri.fireId === undefined || veri.tabanRevizyon === undefined) return 'yok_sayildi';
  const islemId = kimlikUret();
  const eylemAni = d.saat();
  const { fireId, tabanRevizyon, pushId } = veri;
  if (eylem === 'ertele' && pushId !== null) {
    await ertelemeSirasi(async () => {
      const kayit = await d.depo.ertelemeBaslat({ islemId, pushId, fireId, tabanRevizyon, istendi: eylemAni });
      await erteleIsteginiIsle(kayit, d);
    });
  } else {
    await hatirlatmaEylemiGonder({ fireId, tabanRevizyon, eylem, islemId, eylemAni }, d);
  }
  return 'gonderildi';
}

/** PushManager / PushSubscription alt kümesi (testte sahte). */
export type AbonelikBenzeri = {
  endpoint: string;
  getKey(ad: 'p256dh' | 'auth'): ArrayBuffer | null;
  unsubscribe?(): Promise<boolean>;
};
export type PushYoneticisi = {
  getSubscription(): Promise<AbonelikBenzeri | null>;
  subscribe(o: { userVisibleOnly: true; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<AbonelikBenzeri>;
};

/** VAPID anahtarını alır, abone olur, röleye uç noktayı ve Mac'e şifreli anahtarları bildirir. */
export async function pushAbone(d: {
  http: RoleHttp;
  giden: GidenKutusu;
  yonetici: PushYoneticisi;
  abonelik?: AbonelikBenzeri | null;
  eskiAnahtar?: ArrayBuffer | null;
  yenile?: boolean;
}): Promise<string> {
  let abonelik = d.abonelik ?? (await d.yonetici.getSubscription());
  if (d.yenile === true && abonelik?.unsubscribe !== undefined) {
    await abonelik.unsubscribe();
    abonelik = null;
  }
  if (abonelik === null) {
    const anahtar = d.eskiAnahtar == null
      ? b64d((await d.http.json('GET', ROLE_YOLLARI.vapid, VapidYanitiSemasi, { imzali: false, signal: AbortSignal.timeout(PUSH_ISTEK_MS) })).acikAnahtar)
      : new Uint8Array(d.eskiAnahtar);
    abonelik = await d.yonetici.subscribe({ userVisibleOnly: true, applicationServerKey: anahtar });
  }
  const p256dh = abonelik.getKey('p256dh');
  const auth = abonelik.getKey('auth');
  if (p256dh === null || auth === null) throw new Error('abonelik anahtarı yok');
  await d.http.json('POST', ROLE_YOLLARI.pushAbone, TamamYanitiSemasi, {
    govde: { endpoint: abonelik.endpoint }, signal: AbortSignal.timeout(PUSH_ISTEK_MS),
  });
  const kayit = await d.giden.ekle({
    tur: 'push.abone',
    islemId: kimlikUret(),
    endpoint: abonelik.endpoint,
    p256dh: b64e(new Uint8Array(p256dh)),
    auth: b64e(new Uint8Array(auth)),
  });
  if (kayit.durum === 'reddedildi') throw new Error('abonelik zarfı reddedildi');
  return abonelik.endpoint;
}

