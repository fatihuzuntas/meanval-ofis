// Coolify envanteri: sunucular, sunucu ↔ uygulama eşlemesi, sunucu alan adları ve uygulama git alanları.
// Panel başına 6 saatte bir, istekler sıralı; yalnız okuma token'ı (`ofis.coolify.<panel>`). Sonuç
// `env_snapshot(kind='coolify_envanter', target=<panelId>)`; ham yanıt saklanmaz. Panel yoksa sıfır iş.
import { createHash } from 'node:crypto';
import type { OfisYaml } from '@ofis/contracts';
import type { FetchSarmal } from '../../ag/fetchSarmal.js';
import type { Db } from '../../db.js';
import {
  alanlariAyristir, CoolifyEnvanterSemasi, envanterUygulamalari, gitAlanlari, kaynaklariAyristir, sunuculariAyristir,
  type CoolifyEnvanter, type EnvanterUygulamasi,
} from './envanterAyristir.js';
import { CoolifyIstemcisi, CoolifyOkumaHatasi } from './istemci.js';

export const ENVANTER_ARALIK_MS = 6 * 60 * 60_000;
export const ENVANTER_HATA_BEKLEME_MS = 60 * 60_000;
/** Liste git alanı taşımazsa uygulama ayrıntısı en çok günde bir, tur başına sınırlı okunur. */
export const AYRINTI_ARALIK_MS = 24 * 60 * 60_000;
export const AYRINTI_TUR_AZAMI = 20;
export const ENVANTER_TURU = 'coolify_envanter';

type Panel = NonNullable<NonNullable<OfisYaml['ortamlar']>['coolify']>[number];
type Ag = Pick<FetchSarmal, 'cagir' | 'hedefTemelUrl'>;

/** Önbellek geçerlilik anahtarı: panel adresi ya da sır adı değişince eski sunucu/uygulama verisi kullanılmaz. */
export function panelKaynakOzeti(p: Pick<Panel, 'id' | 'kurum' | 'url' | 'sir'>): string {
  return createHash('sha256').update(JSON.stringify([p.id, p.kurum, p.url, p.sir])).digest('hex').slice(0, 16);
}

export interface CoolifyEnvanterSecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  fetchSarmalKur: (panel: { id: string; url: string }) => Ag;
  saat?: () => number;
  /** Kapanış iptali: istekler arasında denetlenir. */
  sinyal?: AbortSignal;
}

export class CoolifyEnvanteri {
  readonly #s: CoolifyEnvanterSecenekleri;
  readonly #saat: () => number;
  /** Panel başına bir sonraki deneme (hata geri çekilmesi; bellekte). */
  readonly #sonraki = new Map<string, number>();
  #suren: Promise<boolean> | null = null;

  constructor(s: CoolifyEnvanterSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
  }

  #paneller(): Panel[] {
    return this.#s.etkin()?.ortamlar?.coolify ?? [];
  }

  /** Yapılandırmadaki panellerin son envanteri (ağsız). */
  oku(): CoolifyEnvanter[] {
    return this.#paneller().flatMap((p) => {
      const e = this.#kayit(p);
      return e === null ? [] : [e];
    });
  }

  /** Coolify sunucu IP'leri ("bizim IP" kümesi). */
  bizimIpler(): Set<string> {
    return new Set(this.oku().flatMap((e) => e.sunucular.flatMap((s) => (s.ip === null ? [] : [s.ip]))));
  }

  /** Vadesi gelen panelleri sırayla okur; tek uçuş. Bir panel okunduysa true. */
  tik(simdi = this.#saat()): Promise<boolean> {
    if (this.#suren !== null) return this.#suren;
    const vadeli = this.#paneller().filter((p) => {
      const once = this.#kayit(p)?.observedAt ?? 0;
      return simdi - once >= ENVANTER_ARALIK_MS && simdi >= (this.#sonraki.get(panelKaynakOzeti(p)) ?? 0);
    });
    if (vadeli.length === 0) return Promise.resolve(false);
    const is = this.#tur(vadeli).finally(() => { if (this.#suren === is) this.#suren = null; });
    this.#suren = is;
    return is;
  }

  async #tur(paneller: readonly Panel[]): Promise<boolean> {
    let okundu = false;
    for (const p of paneller) {
      if (this.#iptalMi()) break;
      try {
        const e = await this.#topla(p);
        if (e === null || this.#iptalMi()) continue;
        this.#s.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES (?, ?, ?, ?)
          ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
        ENVANTER_TURU, p.id, e.observedAt, JSON.stringify(CoolifyEnvanterSemasi.parse(e)));
        this.#sonraki.delete(panelKaynakOzeti(p));
        okundu = true;
      } catch {
        // Hata kaydı yalnız bellekte; eski envanter silinmez (sonraki tur geri çekilmeyle dener).
        this.#sonraki.set(panelKaynakOzeti(p), this.#saat() + ENVANTER_HATA_BEKLEME_MS);
      }
    }
    return okundu;
  }

  #iptalMi(): boolean {
    return this.#s.sinyal?.aborted === true;
  }

  /** Panelin kayıtlı envanteri; kaynak özeti (kurum, URL, sır) uyuşmazsa yok sayılır. */
  #kayit(p: Panel): CoolifyEnvanter | null {
    const satir = this.#s.db.get<{ data_json: string }>(
      'SELECT data_json FROM env_snapshot WHERE kind = ? AND target = ?', ENVANTER_TURU, p.id,
    );
    if (satir === undefined) return null;
    try {
      const e = CoolifyEnvanterSemasi.safeParse(JSON.parse(satir.data_json));
      return e.success && e.data.kurumId === p.kurum && e.data.kaynakOzeti === panelKaynakOzeti(p) ? e.data : null;
    } catch {
      return null;
    }
  }

  async #token(p: Panel): Promise<string | null> {
    const sirAdi = `ofis.coolify.${p.id}`;
    if ((p.sir !== sirAdi && p.sir !== `${sirAdi}.ro`) || sirAdi.length > 125) return null;
    try {
      const t = (await this.#s.sirOku(sirAdi))?.trim();
      return t !== undefined && t !== '' && /^[!-~]+$/.test(t) && t.length <= 4096 ? t : null;
    } catch {
      return null;
    }
  }

  async #topla(p: Panel): Promise<CoolifyEnvanter | null> {
    const token = await this.#token(p);
    if (token === null) return null;
    const istemci = new CoolifyIstemcisi(this.#s.fetchSarmalKur(p), p.id, token, this.#saat,
      () => this.#paneller().some((x) => x.id === p.id && x.url === p.url));
    const iptal = (): void => { if (this.#iptalMi()) throw new CoolifyOkumaHatasi('erisilemedi'); };
    await istemci.surumOku();
    iptal();
    const sunucular = sunuculariAyristir(await istemci.oku('/api/v1/servers'), token);
    if (sunucular === null) throw new CoolifyOkumaHatasi('erisilemedi');
    const uygulamalar = envanterUygulamalari(await istemci.oku('/api/v1/applications'), token);
    if (uygulamalar === null) throw new CoolifyOkumaHatasi('erisilemedi');
    const sunucusu = new Map<string, string>();
    const fqdnler = new Map<string, string[]>();
    for (const s of sunucular) {
      iptal();
      for (const uuid of kaynaklariAyristir(await istemci.oku(`/api/v1/servers/${s.uuid}/resources`), token) ?? []) {
        if (!sunucusu.has(uuid)) sunucusu.set(uuid, s.uuid);
      }
      fqdnler.set(s.uuid, alanlariAyristir(await istemci.oku(`/api/v1/servers/${s.uuid}/domains`), token) ?? []);
    }
    const onceki = new Map((this.#kayit(p)?.uygulamalar ?? []).map((u) => [u.uuid, u]));
    const simdi = this.#saat();
    let ayrintiSayisi = 0;
    const sonuc: EnvanterUygulamasi[] = [];
    for (const { gitVar, ...u } of uygulamalar) {
      const eski = onceki.get(u.uuid);
      let git = { repo: u.repo, dal: u.dal, buildPack: u.buildPack, ayrintiAt: null as number | null };
      if (!gitVar) {
        const taze = eski?.ayrintiAt != null && simdi - eski.ayrintiAt < AYRINTI_ARALIK_MS;
        if (!taze && ayrintiSayisi < AYRINTI_TUR_AZAMI) {
          iptal();
          ayrintiSayisi += 1;
          const a = gitAlanlari(await istemci.oku(`/api/v1/applications/${u.uuid}`), token);
          git = { repo: a.repo, dal: a.dal, buildPack: a.buildPack, ayrintiAt: simdi };
        } else if (eski !== undefined) {
          git = { repo: eski.repo, dal: eski.dal, buildPack: eski.buildPack, ayrintiAt: eski.ayrintiAt };
        }
      }
      sonuc.push({ ...u, ...git, sunucuUuid: sunucusu.get(u.uuid) ?? null });
    }
    return {
      panelId: p.id, kurumId: p.kurum, kaynakOzeti: panelKaynakOzeti(p), observedAt: this.#saat(),
      sunucular: sunucular.map((s) => ({ ...s, fqdnler: fqdnler.get(s.uuid) ?? [] })), uygulamalar: sonuc,
    };
  }
}
