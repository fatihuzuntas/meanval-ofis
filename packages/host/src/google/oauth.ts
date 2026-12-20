// Google masaüstü OAuth (S12, v4 §27.3): sistem tarayıcısı + loopback + PKCE (S256) + `state`.
// Kapsam calendar.readonly + tasks (görev yazımı). Yenileme jetonu Keychain'de, erişim jetonu yalnız
// bellekte. İstemci bilgileri Keychain'den; eski kurulumda kimlik YAML'den okunur.
// Jeton hiçbir log, hata metni, IPC sonucu ya da ortam değişkenine girmez.
import { randomUUID } from 'node:crypto';
import { GOOGLE_KAPSAMLARI, sirKaydet } from '@ofis/contracts';
import { z } from 'zod';
import type { AgHedefi, FetchSarmal } from '../ag/fetchSarmal.js';
import { loopbackDinle, type LoopbackDinleyici } from './loopback.js';
import { durumEsit, pkceUret } from './pkce.js';
import type { GoogleSirDeposu } from './sirDeposu.js';

export const GOOGLE_YETKI_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_HEDEFI = 'google-oauth';
export const GOOGLE_TAKVIM_HEDEFI = 'google-takvim';
export const GOOGLE_GOREV_HEDEFI = 'google-gorevler';
/** LEAD: FetchSarmal `hedefler` listesine eklenir (tarayıcı yetki sayfası host'tan çekilmez). */
export const GOOGLE_AG_HEDEFLERI: readonly AgHedefi[] = [
  { id: GOOGLE_OAUTH_HEDEFI, temelUrl: 'https://oauth2.googleapis.com' },
  { id: GOOGLE_TAKVIM_HEDEFI, temelUrl: 'https://www.googleapis.com/calendar/v3' },
  { id: GOOGLE_GOREV_HEDEFI, temelUrl: 'https://tasks.googleapis.com/tasks/v1' },
];

const ISTEMCI_ID = /^[0-9A-Za-z._-]{8,200}\.apps\.googleusercontent\.com$/;
const ERKEN_YENILE_MS = 60_000;

const JetonYanitiSemasi = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});
const HataYanitiSemasi = z.object({ error: z.string() });

export class GoogleHatasi extends Error {
  constructor(readonly kod: 'istemci_yok' | 'yeniden_baglan' | 'kapsam' | 'akis' | 'ag' | 'yanit'
    | 'baglanti_yok' | 'hesap_bilinmiyor' | 'hesap_eslesmedi' | 'yazma_izni' | 'gorev_yok' | 'kota') {
    super({
      istemci_yok: 'Google OAuth istemcisi yapılandırılmamış',
      yeniden_baglan: 'Google bağlantısı yenilenmeli',
      kapsam: 'Google gerekli izni vermedi',
      akis: 'Google onay akışı tamamlanamadı',
      ag: 'Google’a ulaşılamadı',
      yanit: 'Google yanıtı beklenmedik',
      baglanti_yok: 'Google bağlantısı bulunamadı',
      hesap_bilinmiyor: 'Önceki Google hesabı doğrulanamadı. Bağlantıyı kaldırıp tekrar ekleyin.',
      hesap_eslesmedi: 'Önceki bağlantının Google hesabını seçin',
      yazma_izni: 'Görev yazmak için Google bağlantısını yenileyin',
      gorev_yok: 'Google görevi bulunamadı',
      kota: 'Google istek sınırına ulaşıldı; biraz sonra yeniden deneyin',
    }[kod]);
    this.name = 'GoogleHatasi';
  }
}

export interface GoogleOAuthSecenekleri {
  ag: FetchSarmal;
  sirlar: GoogleSirDeposu;
  istemciId: () => string | undefined;
  simdi?: () => number;
  loopback?: (sureMs?: number, simdi?: () => number) => Promise<LoopbackDinleyici>;
  sureMs?: number;
}

export interface OAuthAkisi {
  url: string;
  sonaErme: number;
  /** Başarıda bağlantı kimliği; yenileme jetonu Keychain'e yazılmıştır. */
  tamamlandi: Promise<string>;
}

export class GoogleOAuth {
  readonly #s: GoogleOAuthSecenekleri;
  readonly #simdi: () => number;
  readonly #erisim = new Map<string, { jeton: string; bitis: number }>();
  /** Son jeton yanıtının `scope`u görev yazımını içeriyor mu (bağlantı başına; yanıtta scope yoksa bilinmez). */
  readonly #yazma = new Map<string, boolean>();
  /** Bağlantı başına kaldırma sayacı: süren yenileme, arada kaldırılan bağlantıya jeton yazmaz (kusur 33). */
  readonly #kaldirma = new Map<string, number>();
  #akis: LoopbackDinleyici | null = null;
  #akisKimligi: symbol | null = null;

  constructor(s: GoogleOAuthSecenekleri) {
    this.#s = s;
    this.#simdi = s.simdi ?? Date.now;
  }

  /** İstemci kimliği + sırrı hazır mı (sır değeri dışarı çıkmaz). */
  istemciHazirMi(): boolean {
    return this.#istemci() !== null;
  }

  akisBekliyorMu(): boolean {
    return this.#akisKimligi !== null;
  }

  /** Onay akışını başlatır; önceki açık akış kapatılır. */
  async baslat(dogrula?: (jeton: string) => Promise<string | undefined>): Promise<OAuthAkisi> {
    const istemci = this.#istemci();
    if (istemci === null) throw new GoogleHatasi('istemci_yok');
    this.#akis?.kapat();
    const akisKimligi = Symbol();
    this.#akisKimligi = akisKimligi;
    const dinleyici = await (this.#s.loopback ?? loopbackDinle)(this.#s.sureMs, this.#simdi).catch((hata: unknown) => {
      if (this.#akisKimligi === akisKimligi) this.#akisKimligi = null;
      throw hata;
    });
    if (this.#akisKimligi !== akisKimligi) {
      void dinleyici.donus.catch(() => undefined);
      dinleyici.kapat();
      throw new GoogleHatasi('akis');
    }
    this.#akis = dinleyici;
    const pkce = pkceUret();
    const url = new URL(GOOGLE_YETKI_URL);
    url.search = new URLSearchParams({
      client_id: istemci.id,
      redirect_uri: dinleyici.redirectUri,
      response_type: 'code',
      scope: GOOGLE_KAPSAMLARI.join(' '),
      code_challenge: pkce.meydanOkuma,
      code_challenge_method: 'S256',
      state: pkce.durum,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    }).toString();

    const tamamlandi = (async () => {
      let donus;
      try {
        donus = await dinleyici.donus;
      } catch {
        throw new GoogleHatasi('akis');
      }
      if (!durumEsit(pkce.durum, donus.durum)) throw new GoogleHatasi('akis');
      const yanit = await this.#jetonIste(istemci, {
        grant_type: 'authorization_code', code: donus.kod, code_verifier: pkce.dogrulayici, redirect_uri: dinleyici.redirectUri,
      });
      if (yanit.refresh_token === undefined) throw new GoogleHatasi('yanit');
      const verilen = new Set((yanit.scope ?? '').split(' ').filter(Boolean));
      if (!verilen.has(GOOGLE_KAPSAMLARI[0])) throw new GoogleHatasi('kapsam');
      const bitis = this.#simdi() + yanit.expires_in * 1000;
      if (this.#akisKimligi !== akisKimligi) throw new GoogleHatasi('akis');
      const baglantiId = await dogrula?.(yanit.access_token) ?? randomUUID();
      if (this.#akisKimligi !== akisKimligi) throw new GoogleHatasi('akis');
      this.#s.sirlar.jetonYaz(baglantiId, yanit.refresh_token);
      this.#erisim.set(baglantiId, { jeton: yanit.access_token, bitis });
      this.#yazma.set(baglantiId, verilen.has(GOOGLE_KAPSAMLARI[1]));
      return baglantiId;
    })().finally(() => {
      if (this.#akisKimligi === akisKimligi) {
        this.#akis = null;
        this.#akisKimligi = null;
      }
    });
    tamamlandi.catch(() => undefined);
    return { url: url.toString(), sonaErme: dinleyici.sonaErme, tamamlandi };
  }

  /** Bellekteki erişim jetonu; süresi dolmuşsa Keychain'deki yenileme jetonuyla yenilenir. */
  async erisimJetonu(baglantiId: string): Promise<string> {
    const onbellek = this.#erisim.get(baglantiId);
    if (onbellek !== undefined && onbellek.bitis - ERKEN_YENILE_MS > this.#simdi()) return onbellek.jeton;
    const istemci = this.#istemci();
    if (istemci === null) throw new GoogleHatasi('istemci_yok');
    const yenileme = this.#s.sirlar.jetonOku(baglantiId);
    if (yenileme === null) throw new GoogleHatasi('yeniden_baglan');
    sirKaydet(yenileme);
    const nesil = this.#kaldirma.get(baglantiId) ?? 0;
    const yanit = await this.#jetonIste(istemci, { grant_type: 'refresh_token', refresh_token: yenileme });
    // Yanıt beklenirken bağlantı kaldırıldıysa ne dönüşümlü jeton Keychain'e ne erişim jetonu belleğe girer.
    if ((this.#kaldirma.get(baglantiId) ?? 0) !== nesil) throw new GoogleHatasi('baglanti_yok');
    // Google yeni yenileme jetonu döndürürse (dönüşümlü) eskisinin yerine yazılır.
    if (yanit.refresh_token !== undefined && yanit.refresh_token !== yenileme) this.#s.sirlar.jetonYaz(baglantiId, yanit.refresh_token);
    this.#erisim.set(baglantiId, { jeton: yanit.access_token, bitis: this.#simdi() + yanit.expires_in * 1000 });
    if (yanit.scope !== undefined) this.#yazma.set(baglantiId, yanit.scope.split(' ').includes(GOOGLE_KAPSAMLARI[1]));
    return yanit.access_token;
  }

  /** Son jeton yanıtına göre görev yazma kapsamı; bu oturumda jeton alınmadıysa undefined. */
  yazmaKapsami(baglantiId: string): boolean | undefined {
    return this.#yazma.get(baglantiId);
  }

  /** Bellekteki erişim jetonunu düşürür (401 sonrası). */
  unut(baglantiId: string): void {
    this.#erisim.delete(baglantiId);
  }

  /** Bağlantı kaldırıldı: erişim jetonu düşer, süren yenilemenin sonucu yazılmaz. */
  kaldir(baglantiId: string): void {
    this.#kaldirma.set(baglantiId, (this.#kaldirma.get(baglantiId) ?? 0) + 1);
    this.#erisim.delete(baglantiId);
    this.#yazma.delete(baglantiId);
  }

  kapat(): void {
    this.#akis?.kapat();
    this.#akis = null;
    this.#akisKimligi = null;
    this.#erisim.clear();
  }

  #istemci(): { id: string; sir: string } | null {
    let sir: string | null;
    try {
      sir = this.#s.sirlar.istemciSirri();
    } catch {
      return null;
    }
    if (sir === null) return null;
    const ayir = sir.indexOf(':');
    const id = ayir === -1 ? this.#s.istemciId() : sir.slice(0, ayir);
    const gizli = ayir === -1 ? sir : sir.slice(ayir + 1);
    if (id === undefined || !ISTEMCI_ID.test(id) || gizli.length === 0) return null;
    sirKaydet(gizli);
    return { id, sir: gizli };
  }

  async #jetonIste(istemci: { id: string; sir: string }, alanlar: Record<string, string>): Promise<z.infer<typeof JetonYanitiSemasi>> {
    const govde = new URLSearchParams({ client_id: istemci.id, client_secret: istemci.sir, ...alanlar }).toString();
    let yanit: Response;
    try {
      yanit = await this.#s.ag.cagir(`${this.#s.ag.hedefTemelUrl(GOOGLE_OAUTH_HEDEFI)}/token`, {
        yontem: 'POST', govde, sirHedefi: GOOGLE_OAUTH_HEDEFI, zamanAsimiMs: 15_000,
        basliklar: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      });
    } catch {
      throw new GoogleHatasi('ag');
    }
    let veri: unknown;
    try {
      veri = await yanit.json();
    } catch {
      throw new GoogleHatasi('yanit');
    }
    if (!yanit.ok) {
      const hata = HataYanitiSemasi.safeParse(veri);
      if (hata.success && (hata.data.error === 'invalid_grant' || hata.data.error === 'unauthorized_client')) {
        throw new GoogleHatasi('yeniden_baglan');
      }
      throw new GoogleHatasi(yanit.status >= 500 ? 'ag' : 'yanit');
    }
    const sonuc = JetonYanitiSemasi.safeParse(veri);
    if (!sonuc.success) throw new GoogleHatasi('yanit');
    // redact() tam değer maskesi (A.40): jeton bir hata/log metnine karışırsa maskelenir.
    sirKaydet(sonuc.data.access_token);
    if (sonuc.data.refresh_token !== undefined) sirKaydet(sonuc.data.refresh_token);
    return sonuc.data;
  }
}
