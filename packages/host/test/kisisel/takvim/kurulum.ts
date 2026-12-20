// Takvim testleri için ortak kurulum: dosya tabanlı kasa erişimi (AES-GCM), sahte EventKit ve
// sahte Google sunucusu (yalnız 127.0.0.1; gerçek ağ ve gerçek sağlayıcı yok).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { z } from 'zod';
import { FetchSarmal } from '../../../src/ag/fetchSarmal.js';
import { dbAc, type Db } from '../../../src/db.js';
import { GoogleApi } from '../../../src/google/api.js';
import { GOOGLE_GOREV_HEDEFI, GOOGLE_OAUTH_HEDEFI, GOOGLE_TAKVIM_HEDEFI, GoogleOAuth } from '../../../src/google/oauth.js';
import { BellekGoogleSirDeposu } from '../../../src/google/sirDeposu.js';
import { migrationUygula } from '../../../src/migrations/index.js';
import { takvimKasaGocu } from '../../../src/kisisel/takvim/goc.js';
import type { EventKitCalistirici } from '../../../src/kisisel/takvim/eventkit.js';
import type { TakvimKasaErisimi } from '../../../src/kisisel/takvim/tipler.js';

export const ISTEMCI_ID = 'test-istemci-123.apps.googleusercontent.com';
export const ISTEMCI_SIRRI = 'GOCSPX-test-istemci-sirri';
export const ERISIM_KANARYA = 'ya29.ERISIMKANARYA0123456789';
export const YENILEME_KANARYA = '1//YENILEMEKANARYA-0123456789';

export function kasaErisimiKur(yol: string): TakvimKasaErisimi & { db: Db } {
  const db = dbAc(yol);
  migrationUygula(db, [takvimKasaGocu(1)]);
  const anahtar = randomBytes(32);
  const aad = (tablo: string, id: string) => Buffer.from(JSON.stringify([tablo, 'veri_enc', id]));
  return {
    db,
    sifrele(tablo, id, veri) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', anahtar, iv);
      c.setAAD(aad(tablo, id));
      const govde = Buffer.concat([c.update(JSON.stringify(veri), 'utf8'), c.final()]);
      return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), govde]);
    },
    coz<T>(tablo: Parameters<TakvimKasaErisimi['coz']>[0], id: string, blob: Uint8Array, sema: z.ZodType<T>): T {
      const b = Buffer.from(blob);
      const d = createDecipheriv('aes-256-gcm', anahtar, b.subarray(1, 13));
      d.setAAD(aad(tablo, id));
      d.setAuthTag(b.subarray(13, 29));
      const metin = Buffer.concat([d.update(b.subarray(29)), d.final()]).toString('utf8');
      return sema.parse(JSON.parse(metin));
    },
  };
}

/** Sahte EventKit: `durum` ve olaylar test içinde değiştirilir; çağrılar sayılır. */
export class SahteEventKit {
  durum: 'tamam' | 'izin_yok' | 'izin_sorulmadi' = 'tamam';
  takvimler = [{ id: 'ek-is', ad: 'İş', hesap: 'iCloud' }];
  olaylar: Array<Record<string, unknown>> = [];
  listeler = [{ id: 'ek-liste', ad: 'Anımsatıcılar', hesap: 'iCloud' }];
  animsaticilar: Array<Record<string, unknown>> = [];
  cagrilar: string[][] = [];
  calistir: EventKitCalistirici = async (argv) => {
    this.cagrilar.push([...argv]);
    if (argv[0] === 'izin-iste') return JSON.stringify({ surum: 1, tur: argv[1], durum: this.durum });
    if (this.durum !== 'tamam') return JSON.stringify({ surum: 1, durum: this.durum });
    if (argv[0] === 'takvim') return JSON.stringify({ surum: 1, durum: 'tamam', takvimler: this.takvimler, olaylar: this.olaylar });
    return JSON.stringify({ surum: 1, durum: 'tamam', listeler: this.listeler, animsaticilar: this.animsaticilar });
  };
}

export type GoogleOlayHam = Record<string, unknown> & { id: string };

/** Sahte Google: token, calendarList, events (syncToken + 410), tasklists, tasks (okuma + POST/PATCH/DELETE). */
export class SahteGoogle {
  sunucu!: Server;
  taban = '';
  istekler: Array<{ yol: string; yetki: string | undefined; govde: string; yontem?: string }> = [];
  takvimler = [{ id: 'primary', summary: 'kullanici@ornek.test', primary: true }];
  olaylar = new Map<string, GoogleOlayHam[]>();
  degisenler = new Map<string, GoogleOlayHam[]>();
  gorevListeleri = [{ id: 'gl-1', title: 'Görevlerim' }];
  gorevler: Array<Record<string, unknown>> = [];
  /** `@default` listesinin kimliği; boşsa ilk liste. */
  varsayilanListe = '';
  /** Yazımda 403 (eski salt-okuma jetonu). */
  yazmaYasak = false;
  /** Sonraki n yazım isteği 401 alır (jeton yenileme denemesi). */
  yazma401 = 0;
  /** Jeton yanıtının `scope`u (eski bağlantı: tasks.readonly). */
  kapsam = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks';
  /** Yanıt hesaplandıktan sonra, gönderilmeden önce beklenir (yarış testleri: eski anlık görüntü). */
  bekle: ((yontem: string, yol: string) => Promise<void>) | undefined;
  /** Tamamlanma damgası saati. */
  saat: () => number = Date.now;
  gone = false;
  tamSenkronHatasi = false;
  agYok = false;
  yenilemeGecersiz = false;
  yenilemeJetonu = YENILEME_KANARYA;
  erisimSuresiSn = 3600;
  #sayac = 0;

  async baslat(): Promise<void> {
    this.sunucu = createServer((i, y) => { void this.#isle(i, y); });
    await new Promise<void>(c => this.sunucu.listen(0, '127.0.0.1', c));
    this.taban = `http://127.0.0.1:${(this.sunucu.address() as AddressInfo).port}`;
  }

  kapat(): Promise<void> {
    this.sunucu.closeAllConnections();
    return new Promise(c => this.sunucu.close(() => c()));
  }

  ag(): FetchSarmal {
    return new FetchSarmal({
      varsayilanTelegram: false,
      hedefler: [
        { id: GOOGLE_OAUTH_HEDEFI, temelUrl: `${this.taban}/oauth`, testLoopbackIzni: true },
        { id: GOOGLE_TAKVIM_HEDEFI, temelUrl: `${this.taban}/calendar/v3`, testLoopbackIzni: true },
        { id: GOOGLE_GOREV_HEDEFI, temelUrl: `${this.taban}/tasks/v1`, testLoopbackIzni: true },
      ],
    });
  }

  async #isle(istek: IncomingMessage, yanit: ServerResponse): Promise<void> {
    let govde = '';
    for await (const parca of istek) govde += String(parca);
    const url = new URL(istek.url ?? '/', this.taban);
    this.istekler.push({ yol: url.pathname + url.search, yetki: istek.headers.authorization, govde, yontem: istek.method ?? 'GET' });
    const json = (durum: number, veri: unknown) => {
      yanit.writeHead(durum, { 'content-type': 'application/json' });
      yanit.end(JSON.stringify(veri));
    };
    if (this.agYok) { yanit.destroy(); return; }
    if (url.pathname === '/oauth/token') {
      const p = new URLSearchParams(govde);
      if (p.get('grant_type') === 'refresh_token' && this.yenilemeGecersiz) { json(400, { error: 'invalid_grant' }); return; }
      json(200, {
        access_token: ERISIM_KANARYA, expires_in: this.erisimSuresiSn, token_type: 'Bearer',
        scope: this.kapsam,
        ...(p.get('grant_type') === 'authorization_code' ? { refresh_token: this.yenilemeJetonu } : {}),
      });
      return;
    }
    if (istek.headers.authorization !== `Bearer ${ERISIM_KANARYA}`) { json(401, { error: 'unauthorized' }); return; }
    if (url.pathname === '/calendar/v3/calendars/primary') {
      json(200, { id: this.takvimler.find(t => t.primary)?.id });
      return;
    }
    if (url.pathname === '/calendar/v3/users/me/calendarList') { json(200, { items: this.takvimler }); return; }
    const olay = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(url.pathname);
    if (olay?.[1] !== undefined) {
      const takvim = decodeURIComponent(olay[1]);
      const sync = url.searchParams.get('syncToken');
      if (sync !== null && this.gone) { this.gone = false; json(410, { error: { code: 410 } }); return; }
      if (sync === null && this.tamSenkronHatasi) { yanit.destroy(); return; }
      const items = sync === null ? this.olaylar.get(takvim) ?? [] : this.degisenler.get(takvim) ?? [];
      if (sync !== null) this.degisenler.delete(takvim);
      json(200, { items, nextSyncToken: `st-${++this.#sayac}` });
      return;
    }
    if (url.pathname === '/tasks/v1/users/@me/lists') { json(200, { items: this.gorevListeleri }); return; }
    if (url.pathname === '/tasks/v1/users/@me/lists/@default') {
      json(200, { id: this.varsayilanListe || this.gorevListeleri[0]?.id, title: 'Varsayılan' });
      return;
    }
    const yontem = istek.method ?? 'GET';
    if (yontem === 'GET' && /^\/tasks\/v1\/lists\/[^/]+\/tasks$/.test(url.pathname)) {
      const items = structuredClone(this.#gorevSuz(url.searchParams));
      await this.bekle?.(yontem, url.pathname);
      json(200, { items });
      return;
    }
    if (yontem !== 'GET' && url.pathname.startsWith('/tasks/v1/lists/')) {
      let sonuc: [number, unknown] = [500, null];
      this.#gorevYaz(yontem, url.pathname, govde, (d, v) => { sonuc = [d, structuredClone(v)]; });
      await this.bekle?.(yontem, url.pathname);
      json(...sonuc);
      return;
    }
    json(404, { error: 'yok' });
  }

  /** showCompleted=false açıkları; completedMin verilirse yalnız o andan sonra tamamlananları döndürür. */
  #gorevSuz(p: URLSearchParams): Array<Record<string, unknown>> {
    if (p.get('showCompleted') === 'false') return this.gorevler.filter(g => g['status'] !== 'completed');
    const min = p.get('completedMin');
    if (min === null) return this.gorevler;
    return this.gorevler.filter(g => g['status'] === 'completed' && Date.parse(String(g['completed'] ?? '')) >= Date.parse(min));
  }

  #gorevYaz(yontem: string, yol: string, govde: string, json: (durum: number, veri: unknown) => void): void {
    if (this.yazma401 > 0) { this.yazma401--; json(401, { error: 'unauthorized' }); return; }
    if (this.yazmaYasak) {
      json(403, { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } });
      return;
    }
    const gorevId = /^\/tasks\/v1\/lists\/[^/]+\/tasks\/([^/]+)$/.exec(yol)?.[1];
    const yama = govde === '' ? {} : JSON.parse(govde) as Record<string, unknown>;
    if (yontem === 'POST' && gorevId === undefined) {
      const yeni: Record<string, unknown> = { id: `yeni-${++this.#sayac}`, status: 'needsAction', ...yama };
      this.gorevler.push(yeni);
      json(200, yeni);
      return;
    }
    const i = this.gorevler.findIndex(g => g['id'] === (gorevId === undefined ? '' : decodeURIComponent(gorevId)));
    const g = this.gorevler[i];
    if (g === undefined) { json(404, { error: { code: 404 } }); return; }
    if (yontem === 'DELETE') {
      this.gorevler.splice(i, 1);
      json(204, undefined);
      return;
    }
    for (const [ad, deger] of Object.entries(yama)) {
      if (deger === null) delete g[ad];
      else g[ad] = deger;
    }
    if (yama['status'] === 'completed') g['completed'] = new Date(this.saat()).toISOString();
    json(200, g);
  }
}

export interface GoogleKurulumu {
  sahte: SahteGoogle;
  sirlar: BellekGoogleSirDeposu;
  oauth: GoogleOAuth;
  api: GoogleApi;
}

export async function googleKur(simdi: () => number = Date.now): Promise<GoogleKurulumu> {
  const sahte = new SahteGoogle();
  await sahte.baslat();
  const ag = sahte.ag();
  const sirlar = new BellekGoogleSirDeposu(ISTEMCI_SIRRI);
  const oauth = new GoogleOAuth({ ag, sirlar, istemciId: () => ISTEMCI_ID, simdi });
  return { sahte, sirlar, oauth, api: new GoogleApi(ag, oauth) };
}

/** Tarayıcı yerine yetki URL'sindeki redirect_uri'ye dönüş isteği atar. */
export async function tarayiciDonusu(yetkiUrl: string, ek: Record<string, string> = {}): Promise<Response> {
  const u = new URL(yetkiUrl);
  const donus = new URL(u.searchParams.get('redirect_uri') ?? '');
  donus.search = new URLSearchParams({ code: 'yetki-kodu', state: u.searchParams.get('state') ?? '', ...ek }).toString();
  return fetch(donus);
}
