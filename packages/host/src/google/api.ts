// Google Calendar v3 (salt-okuma) + Tasks v1 (okuma ve görev yazımı) istemcisi. Tek ağ yolu FetchSarmal;
// erişim jetonu yalnız `sirBasliklari` ile kendi hedefine gider. 401'de jeton bir kez yenilenir; 410
// `GoogleSenkronGecersiz`; yazımda kapsam yetersizliği `yazma_izni`, kota/hız sınırı `kota`.
import { z } from 'zod';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import { GOOGLE_GOREV_HEDEFI, GOOGLE_TAKVIM_HEDEFI, GoogleHatasi } from './oauth.js';

const ENFAZLA_SAYFA = 25;
const KAPSAM_YETERSIZ = /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient_scope/;
const KOTA = /rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|quotaExceeded|RATE_LIMIT_EXCEEDED|RESOURCE_EXHAUSTED/;

export class GoogleSenkronGecersiz extends Error {
  constructor() {
    super('Google senkron jetonu geçersiz (410)');
    this.name = 'GoogleSenkronGecersiz';
  }
}

const Zaman = z.object({ date: z.string().optional(), dateTime: z.string().optional() });
export const GoogleOlaySemasi = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  summary: z.string().optional(),
  iCalUID: z.string().optional(),
  recurringEventId: z.string().optional(),
  start: Zaman.optional(),
  end: Zaman.optional(),
  originalStartTime: Zaman.optional(),
});
export type GoogleOlay = z.infer<typeof GoogleOlaySemasi>;
const OlaySayfasi = z.object({
  items: z.array(GoogleOlaySemasi).optional(),
  nextPageToken: z.string().optional(),
  nextSyncToken: z.string().optional(),
});
const TakvimSayfasi = z.object({
  items: z.array(z.object({ id: z.string().min(1), summary: z.string().optional(), primary: z.boolean().optional() })).optional(),
  nextPageToken: z.string().optional(),
});
const ListeSayfasi = z.object({
  items: z.array(z.object({ id: z.string().min(1), title: z.string().optional() })).optional(),
  nextPageToken: z.string().optional(),
});
export const GoogleGorevSemasi = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  due: z.string().optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
  completed: z.string().optional(),
  deleted: z.boolean().optional(),
});
export type GoogleGorev = z.infer<typeof GoogleGorevSemasi>;
const GorevSayfasi = z.object({ items: z.array(GoogleGorevSemasi).optional(), nextPageToken: z.string().optional() });

/** Görev yazım alanları; `vadeGun`/`not` null ise Google'da temizlenir. */
export interface GoogleGorevYamasi {
  baslik?: string;
  not?: string | null;
  vadeGun?: string | null;
  tamamlandi?: boolean;
}

type Yontem = 'GET' | 'POST' | 'PATCH' | 'DELETE';
interface IstekGovdesi {
  yontem: Yontem;
  govde?: unknown;
}

/** Tasks API vadeyi yalnız gün olarak tutar; saat kısmı her zaman gece yarısı UTC. */
function vadeMetni(gun: string): string {
  return `${gun}T00:00:00.000Z`;
}

function gorevGovdesi(y: GoogleGorevYamasi): Record<string, unknown> {
  const govde: Record<string, unknown> = {};
  if (y.baslik !== undefined) govde['title'] = y.baslik;
  if (y.not !== undefined) govde['notes'] = y.not;
  if (y.vadeGun !== undefined) govde['due'] = y.vadeGun === null ? null : vadeMetni(y.vadeGun);
  if (y.tamamlandi === true) govde['status'] = 'completed';
  if (y.tamamlandi === false) Object.assign(govde, { status: 'needsAction', completed: null });
  return govde;
}

export interface GoogleJetonKaynagi {
  erisimJetonu(baglantiId: string): Promise<string>;
  unut(baglantiId: string): void;
}

export interface OlaySorgusu {
  syncToken?: string;
  timeMin?: string;
  timeMax?: string;
}

export class GoogleApi {
  readonly #ag: FetchSarmal;
  readonly #jeton: GoogleJetonKaynagi;

  constructor(ag: FetchSarmal, jeton: GoogleJetonKaynagi) {
    this.#ag = ag;
    this.#jeton = jeton;
  }

  async takvimler(baglantiId: string): Promise<Array<{ id: string; ad: string; birincil: boolean }>> {
    const sayfalar = await this.#sayfala(baglantiId, GOOGLE_TAKVIM_HEDEFI, '/users/me/calendarList', {}, TakvimSayfasi);
    return sayfalar.flatMap(s => s.items ?? []).map(t => ({ id: t.id, ad: t.summary ?? '', birincil: t.primary === true }));
  }

  async birincilTakvimKimligi(jeton: string): Promise<string> {
    const yanit = await this.#istek(jeton, GOOGLE_TAKVIM_HEDEFI, '/calendars/primary');
    const sonuc = z.object({ id: z.string().min(1) }).safeParse(await this.#yanitCoz(yanit));
    if (!sonuc.success) throw new GoogleHatasi('yanit');
    return sonuc.data.id;
  }

  async olaylar(baglantiId: string, takvimId: string, sorgu: OlaySorgusu): Promise<{ olaylar: GoogleOlay[]; syncToken: string | null }> {
    const p: Record<string, string> = { singleEvents: 'true', maxResults: '250' };
    if (sorgu.syncToken !== undefined) p['syncToken'] = sorgu.syncToken;
    else {
      if (sorgu.timeMin !== undefined) p['timeMin'] = sorgu.timeMin;
      if (sorgu.timeMax !== undefined) p['timeMax'] = sorgu.timeMax;
    }
    const yol = `/calendars/${encodeURIComponent(takvimId)}/events`;
    const sayfalar = await this.#sayfala(baglantiId, GOOGLE_TAKVIM_HEDEFI, yol, p, OlaySayfasi);
    return { olaylar: sayfalar.flatMap(s => s.items ?? []), syncToken: sayfalar.at(-1)?.nextSyncToken ?? null };
  }

  async gorevListeleri(baglantiId: string): Promise<Array<{ id: string; ad: string }>> {
    const sayfalar = await this.#sayfala(baglantiId, GOOGLE_GOREV_HEDEFI, '/users/@me/lists', {}, ListeSayfasi);
    return sayfalar.flatMap(s => s.items ?? []).map(l => ({ id: l.id, ad: l.title ?? '' }));
  }

  /** Tamamlanmamış görevler. */
  async gorevler(baglantiId: string, listeId: string): Promise<GoogleGorev[]> {
    const yol = `/lists/${encodeURIComponent(listeId)}/tasks`;
    const p = { showCompleted: 'false', showHidden: 'false', maxResults: '100' };
    const sayfalar = await this.#sayfala(baglantiId, GOOGLE_GOREV_HEDEFI, yol, p, GorevSayfasi);
    return sayfalar.flatMap(s => s.items ?? []);
  }

  /** `enErken` (RFC 3339) sonrası tamamlananlar; birinci taraf istemcide tamamlanan görev gizli olur (showHidden). */
  async tamamlananGorevler(baglantiId: string, listeId: string, enErken: string): Promise<GoogleGorev[]> {
    const yol = `/lists/${encodeURIComponent(listeId)}/tasks`;
    const p = { showCompleted: 'true', showHidden: 'true', completedMin: enErken, maxResults: '100' };
    const sayfalar = await this.#sayfala(baglantiId, GOOGLE_GOREV_HEDEFI, yol, p, GorevSayfasi);
    return sayfalar.flatMap(s => s.items ?? []).filter(g => g.status === 'completed');
  }

  /** `@default` listesinin gerçek kimliği (kaynak eşlemesi için). */
  async varsayilanGorevListesi(baglantiId: string): Promise<string> {
    const sonuc = z.object({ id: z.string().min(1) }).safeParse(
      await this.#getir(baglantiId, GOOGLE_GOREV_HEDEFI, '/users/@me/lists/@default'));
    if (!sonuc.success) throw new GoogleHatasi('yanit');
    return sonuc.data.id;
  }

  async gorevEkle(baglantiId: string, listeId: string, g: { baslik: string; not?: string; vadeGun?: string }): Promise<GoogleGorev> {
    const govde = gorevGovdesi({ baslik: g.baslik, ...(g.not === undefined ? {} : { not: g.not }),
      ...(g.vadeGun === undefined ? {} : { vadeGun: g.vadeGun }) });
    return this.#gorevYaz(baglantiId, `/lists/${encodeURIComponent(listeId)}/tasks`, { yontem: 'POST', govde });
  }

  async gorevGuncelle(baglantiId: string, listeId: string, gorevId: string, yama: GoogleGorevYamasi): Promise<GoogleGorev> {
    const yol = `/lists/${encodeURIComponent(listeId)}/tasks/${encodeURIComponent(gorevId)}`;
    return this.#gorevYaz(baglantiId, yol, { yontem: 'PATCH', govde: gorevGovdesi(yama) });
  }

  /** 204 silindi (true); 404/410 zaten yok (false), ikisi de başarı. */
  async gorevSil(baglantiId: string, listeId: string, gorevId: string): Promise<boolean> {
    const yol = `/lists/${encodeURIComponent(listeId)}/tasks/${encodeURIComponent(gorevId)}`;
    const yanit = await this.#cagir(baglantiId, GOOGLE_GOREV_HEDEFI, yol, { yontem: 'DELETE' });
    if (yanit.status === 404 || yanit.status === 410) return false;
    await this.#yazimDenetle(yanit);
    return true;
  }

  async #gorevYaz(baglantiId: string, yol: string, istek: IstekGovdesi): Promise<GoogleGorev> {
    const yanit = await this.#cagir(baglantiId, GOOGLE_GOREV_HEDEFI, yol, istek);
    // Eklemede 404 listenin yokluğudur (görev değil): beklenmedik yanıt.
    if (yanit.status === 404 || yanit.status === 410) throw new GoogleHatasi(istek.yontem === 'POST' ? 'yanit' : 'gorev_yok');
    await this.#yazimDenetle(yanit);
    const sonuc = GoogleGorevSemasi.safeParse(await this.#yanitCoz(yanit));
    if (!sonuc.success) throw new GoogleHatasi('yanit');
    return sonuc.data;
  }

  /**
   * Yazım hatası sınıfı: yalnız kapsam yetersizliği `yazma_izni`; kota/hız sınırı (403 ya da 429) `kota`;
   * 5xx `ag` (sonucu belirsiz); API kapalı ve diğer 4xx `yanit`.
   */
  async #yazimDenetle(yanit: Response): Promise<void> {
    if (yanit.ok) return;
    if (yanit.status >= 500) throw new GoogleHatasi('ag');
    const metin = `${yanit.headers.get('www-authenticate') ?? ''} ${await yanit.text().catch(() => '')}`;
    if (yanit.status === 403 && KAPSAM_YETERSIZ.test(metin)) throw new GoogleHatasi('yazma_izni');
    if (yanit.status === 429 || KOTA.test(metin)) throw new GoogleHatasi('kota');
    throw new GoogleHatasi('yanit');
  }

  async #sayfala<T extends { nextPageToken?: string | undefined }>(
    baglantiId: string, hedef: string, yol: string, params: Record<string, string>, sema: z.ZodType<T>,
  ): Promise<T[]> {
    const sonuc: T[] = [];
    let sayfa: string | undefined;
    do {
      const sorgu = new URLSearchParams(params);
      if (sayfa !== undefined) sorgu.set('pageToken', sayfa);
      const veri = sema.safeParse(await this.#getir(baglantiId, hedef, `${yol}?${sorgu.toString()}`));
      if (!veri.success) throw new GoogleHatasi('yanit');
      sonuc.push(veri.data);
      sayfa = veri.data.nextPageToken;
    } while (sayfa !== undefined && sonuc.length < ENFAZLA_SAYFA);
    return sonuc;
  }

  async #getir(baglantiId: string, hedef: string, yolVeSorgu: string): Promise<unknown> {
    return this.#yanitCoz(await this.#cagir(baglantiId, hedef, yolVeSorgu, { yontem: 'GET' }));
  }

  /** Jetonlu istek; 401'de jeton bir kez yenilenip yeniden denenir, ikincisinde `yeniden_baglan`. */
  async #cagir(baglantiId: string, hedef: string, yolVeSorgu: string, istek: IstekGovdesi, tekrar = true): Promise<Response> {
    const jeton = await this.#jeton.erisimJetonu(baglantiId);
    const yanit = await this.#istek(jeton, hedef, yolVeSorgu, istek);
    if (yanit.status === 401) {
      this.#jeton.unut(baglantiId);
      if (tekrar) return this.#cagir(baglantiId, hedef, yolVeSorgu, istek, false);
      throw new GoogleHatasi('yeniden_baglan');
    }
    return yanit;
  }

  async #istek(jeton: string, hedef: string, yolVeSorgu: string, istek: IstekGovdesi = { yontem: 'GET' }): Promise<Response> {
    const govdeli = istek.govde !== undefined;
    try {
      return await this.#ag.cagir(`${this.#ag.hedefTemelUrl(hedef)}${yolVeSorgu}`, {
        yontem: istek.yontem, sirHedefi: hedef, sirBasliklari: { authorization: `Bearer ${jeton}` },
        basliklar: { accept: 'application/json', ...(govdeli ? { 'content-type': 'application/json' } : {}) },
        ...(govdeli ? { govde: JSON.stringify(istek.govde) } : {}), zamanAsimiMs: 20_000,
      });
    } catch {
      throw new GoogleHatasi('ag');
    }
  }

  async #yanitCoz(yanit: Response): Promise<unknown> {
    if (yanit.status === 410) throw new GoogleSenkronGecersiz();
    if (!yanit.ok) throw new GoogleHatasi(yanit.status >= 500 || yanit.status === 429 ? 'ag' : 'yanit');
    try {
      return await yanit.json();
    } catch {
      throw new GoogleHatasi('yanit');
    }
  }
}
