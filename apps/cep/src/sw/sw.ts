// Service worker: uygulama kabuğu önbelleği, Web Push bildirimi, bildirim eylemleri, giden kutusu boşaltma.
// `/v1/*` ASLA önbelleğe alınmaz. Eylemler kilit ekranını açmadan çalışır (bilinçli; düşük etki).
import { bildirimHedefi, derinBagYolu, type DerinBagHedefi } from '../cekirdek/derinBag.js';
import { GidenKutusu, httpZamanAsimiMs } from '../cekirdek/gidenKutusu.js';
import { IdbDepo } from '../cekirdek/idbDepo.js';
import {
  arkaPlanEsitle,
  bildirimEylemiIsle,
  bildirimSecenekleri,
  bildirimVerisiOku,
  ertelemeleriYenidenDene,
  GIDEN_SYNC_ETIKETI,
  pushAbone,
  pushYukuCoz,
  swOnbellekUygunMu,
  yedekBildirim,
} from '../cekirdek/push.js';
import { PAYLASIM_YOLU } from '../cekirdek/paylasim.js';
import { RoleHttp } from '../cekirdek/roleIstemci.js';
import { ROLE_YOLLARI, ZarfGonderYanitiSemasi } from '@ofis/mobil-protokol';

declare const __CEP_SURUMU__: string;

const sw = self as unknown as ServiceWorkerGlobalScope;
const KABUK = `meanval-cep-kabuk-${__CEP_SURUMU__}`;
const KABUK_DOSYALARI = ['/', '/index.html', '/manifest.webmanifest', '/simge.svg', '/simge-192.png', '/simge-512.png'];

/** index.html içindeki `/assets/...` bağlantıları. */
function varliklariAyikla(html: string): string[] {
  const kume = new Set<string>();
  for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) if (m[1] !== undefined) kume.add(m[1]);
  return [...kume];
}

sw.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const onbellek = await caches.open(KABUK);
      await onbellek.addAll(KABUK_DOSYALARI);
      const yanit = await onbellek.match('/index.html');
      if (yanit !== undefined) await onbellek.addAll(varliklariAyikla(await yanit.text()));
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const ad of await caches.keys()) if (ad.startsWith('meanval-cep-') && ad !== KABUK) await caches.delete(ad);
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (!swOnbellekUygunMu(url, e.request.method, sw.location.origin)) return;
  if (e.request.mode === 'navigate') {
    // Paylaşılan metni ağ isteğine ekleme; mevcut kabuk URL'den taslağı okur.
    if (url.pathname === PAYLASIM_YOLU) {
      e.respondWith(caches.match('/index.html').then((kabuk) => kabuk ?? fetch('/index.html')));
      return;
    }
    // Ağ öncelikli; çevrimdışıysa önbellekteki kabuk.
    e.respondWith(
      fetch(e.request).catch(async () => (await caches.match('/index.html')) ?? Response.error()),
    );
    return;
  }
  e.respondWith(
    (async () => {
      const eslesen = await caches.match(e.request);
      if (eslesen !== undefined) return eslesen;
      const yanit = await fetch(e.request);
      if (yanit.ok && url.pathname.startsWith('/assets/')) {
        const onbellek = await caches.open(KABUK);
        await onbellek.put(e.request, yanit.clone());
      }
      return yanit;
    })(),
  );
});

sw.addEventListener('push', (e) => {
  let ham: unknown;
  try {
    ham = e.data?.json() ?? null;
  } catch {
    ham = null;
  }
  const p = pushYukuCoz(ham);
  const { baslik, secenekler } = p === null ? yedekBildirim() : bildirimSecenekleri(p);
  e.waitUntil(Promise.all([
    sw.registration.showNotification(baslik, secenekler as NotificationOptions),
    bagimliliklar().then(kuyruguBosalt).catch(() => arkaPlanEsitle(sw.registration)),
  ]));
});

async function bagimliliklar() {
  const depo = await IdbDepo.ac();
  const saat = () => Date.now();
  const http = new RoleHttp(sw.location.origin, (u, i) => fetch(u, i), saat, async () => {
    const [a, e] = await Promise.all([depo.anahtarlarAl(), depo.eslemeAl()]);
    return a === null || e === null || e.durum !== 'etkin' ? null : { cihazId: e.cihazId, edGizli: a.e.gizli };
  });
  const giden = new GidenKutusu({
    depo,
    saat,
    isTtlSaat: () => 72,
    tasiyici: {
      wsGonder: () => false,
      httpGonder: async (zarf) => {
        await http.json('POST', ROLE_YOLLARI.zarf, ZarfGonderYanitiSemasi, { govde: zarf, signal: AbortSignal.timeout(httpZamanAsimiMs(zarf)) });
      },
    },
  });
  return { depo, saat, http, giden };
}

async function kuyruguBosalt(d: Awaited<ReturnType<typeof bagimliliklar>>, syncOlayi = false): Promise<void> {
  const ertelemeBekliyor = await ertelemeleriYenidenDene(d);
  await d.giden.bosalt(true);
  const zarfBekliyor = (await d.giden.liste()).some((k) => k.durum === 'telefonda');
  if (!ertelemeBekliyor && !zarfBekliyor) return;
  if (syncOlayi) throw new Error('kuyruk bekliyor');
  await arkaPlanEsitle(sw.registration);
}

async function pencereyiAc(hedef?: DerinBagHedefi): Promise<void> {
  const pencereler = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const ilk = pencereler[0];
  if (ilk !== undefined) {
    await ilk.focus();
    if (hedef !== undefined) ilk.postMessage({ t: 'bildirim.ac', ekran: hedef.ekran, gorevId: hedef.gorevId });
    return;
  }
  await sw.clients.openWindow(hedef === undefined ? '/' : derinBagYolu(hedef));
}

sw.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const veri = bildirimVerisiOku(e.notification.data);
  if (e.action === '') {
    e.waitUntil(pencereyiAc(bildirimHedefi(veri?.tur ?? 'bilinmiyor', e.notification.tag)));
    return;
  }
  if (veri === null) {
    e.waitUntil(pencereyiAc());
    return;
  }
  e.waitUntil(
    (async () => {
      const d = await bagimliliklar();
      if (await bildirimEylemiIsle(e.action, veri, d) === 'yok_sayildi') return;
      const [ertelemeler, zarflar] = await Promise.all([d.depo.ertelemeListe(), d.giden.liste()]);
      if (ertelemeler.length > 0 || zarflar.some((k) => k.durum === 'telefonda')) await arkaPlanEsitle(sw.registration);
    })().catch(() => arkaPlanEsitle(sw.registration)),
  );
});

const ABONELIK_SYNC_ETIKETI = 'push-abone';

async function aboneligiYenile(olay?: ExtendableEvent & {
  newSubscription?: PushSubscription | null;
  oldSubscription?: PushSubscription | null;
}): Promise<void> {
  const d = await bagimliliklar();
  if ((await d.depo.eslemeAl())?.durum !== 'etkin') return;
  await pushAbone({
    ...d,
    yonetici: sw.registration.pushManager,
    abonelik: olay?.newSubscription ?? null,
    eskiAnahtar: olay?.oldSubscription?.options.applicationServerKey ?? null,
  });
  await d.depo.pushDurumuYaz('gecerli');
  await kuyruguBosalt(d).catch(() => arkaPlanEsitle(sw.registration));
}

sw.addEventListener('pushsubscriptionchange', (e) => {
  const olay = e as ExtendableEvent;
  olay.waitUntil(aboneligiYenile(olay).catch(async () => {
    await (await IdbDepo.ac()).pushDurumuYaz('gecersiz_uc');
    await arkaPlanEsitle(sw.registration, ABONELIK_SYNC_ETIKETI);
  }));
});

sw.addEventListener('sync', (e) => {
  const olay = e as ExtendableEvent & { tag?: string };
  if (olay.tag === GIDEN_SYNC_ETIKETI) olay.waitUntil(bagimliliklar().then((d) => kuyruguBosalt(d, true)));
  if (olay.tag === ABONELIK_SYNC_ETIKETI) olay.waitUntil(aboneligiYenile());
});
