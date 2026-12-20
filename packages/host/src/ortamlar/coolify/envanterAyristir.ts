// Coolify envanteri ayrıştırıcısı (saf): yalnız seçilen alanlar okunur. Sunucu `settings` içindeki
// sentinel_token, logdrain_*, ssh_host_key*; uygulamadaki http_basic_auth_*, manual_webhook_secret_*,
// docker_compose_raw, git_full_url ve benzerleri hiçbir yere yazılmaz. Ham yanıt saklanmaz.
import { isIP } from 'node:net';
import { OrtamKimligiSemasi, redact } from '@ofis/contracts';
import { z } from 'zod';
import { alanAdiNormalize } from '../../kesif/alanAdi.js';
import { repoNormalize } from '../../musteri/bagDegeri.js';

export const ENVANTER_UYGULAMA_AZAMI = 500;
export const ENVANTER_SUNUCU_AZAMI = 100;
const KIMLIK = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const Kimlik = z.string().regex(KIMLIK);
const Ad = z.string().max(160).nullable();

const SunucuSemasi = z.strictObject({
  uuid: Kimlik,
  ad: Ad,
  /** Yalnız IP ise; ad (hostname) "bizim IP" kümesine girmez. */
  ip: z.string().max(45).nullable(),
  erisilebilir: z.boolean().nullable(),
  kullanilabilir: z.boolean().nullable(),
  /** `/servers/{uuid}/domains`: alan adları (normalize). */
  fqdnler: z.array(z.string().max(253)).max(500),
});

const UygulamaSemasi = z.strictObject({
  uuid: Kimlik,
  ad: Ad,
  sunucuUuid: Kimlik.nullable(),
  /** `sahip/ad` küçük harf; GitHub dışı ya da yoksa null. */
  repo: z.string().max(201).nullable(),
  dal: z.string().max(200).nullable(),
  buildPack: z.string().max(40).nullable(),
  fqdnler: z.array(z.string().max(253)).max(32),
  /** Liste yanıtı git alanı taşımadıysa son ayrıntı okumasının anı. */
  ayrintiAt: z.int().nonnegative().nullable(),
});

export const CoolifyEnvanterSemasi = z.strictObject({
  panelId: OrtamKimligiSemasi,
  kurumId: OrtamKimligiSemasi,
  /** Panel kimliği, kurum, URL ve sır adının özeti; değişince eski envanter okunmaz. */
  kaynakOzeti: z.string().regex(/^[0-9a-f]{16}$/),
  observedAt: z.int().nonnegative(),
  sunucular: z.array(SunucuSemasi).max(ENVANTER_SUNUCU_AZAMI),
  uygulamalar: z.array(UygulamaSemasi).max(ENVANTER_UYGULAMA_AZAMI),
});

export type CoolifyEnvanter = z.infer<typeof CoolifyEnvanterSemasi>;
export type EnvanterSunucusu = z.infer<typeof SunucuSemasi>;
export type EnvanterUygulamasi = z.infer<typeof UygulamaSemasi>;

const nesneMi = (d: unknown): d is Record<string, unknown> => typeof d === 'object' && d !== null && !Array.isArray(d);

/** Token taşımayan, kontrol karaktersiz kısa metin; değilse null. */
function metin(d: unknown, token: string, azami: number): string | null {
  if (typeof d !== 'string' || d.includes(token)) return null;
  const t = redact(d, { kayitliSirlar: [token] }).replace(/[\p{Cc}]/gu, '').trim().slice(0, azami);
  return t === '' ? null : t;
}

const kimlik = (d: unknown, token: string): string | null =>
  typeof d === 'string' && KIMLIK.test(d) && !d.includes(token) ? d : null;

const bayrak = (d: unknown): boolean | null => (typeof d === 'boolean' ? d : d === 1 ? true : d === 0 ? false : null);

/** Normalize alan adları; token taşıyan ya da redaksiyonun değiştirdiği değer atılır (`fqdnCoz` ile aynı denetim). */
function fqdnListesi(d: unknown, azami: number, token: string): string[] {
  const ham = typeof d === 'string' ? d.split(',') : Array.isArray(d) ? d : [];
  const sonuc = new Set<string>();
  const kucuk = token.toLowerCase();
  for (const x of ham.slice(0, azami * 2)) {
    if (typeof x !== 'string' || x.toLowerCase().includes(kucuk)) continue;
    const f = alanAdiNormalize(x);
    if (f !== null && !f.includes(kucuk) && redact(f, { kayitliSirlar: [token] }) === f) sonuc.add(f);
  }
  return [...sonuc].sort().slice(0, azami);
}

/** `GET /servers`: uuid, name, ip, settings.is_reachable, settings.is_usable. */
export function sunuculariAyristir(ham: unknown, token: string): Omit<EnvanterSunucusu, 'fqdnler'>[] | null {
  if (!Array.isArray(ham)) return null;
  const sonuc: Omit<EnvanterSunucusu, 'fqdnler'>[] = [];
  for (const s of ham.slice(0, ENVANTER_SUNUCU_AZAMI)) {
    if (!nesneMi(s)) continue;
    const uuid = kimlik(s['uuid'], token);
    if (uuid === null) continue;
    const ip = typeof s['ip'] === 'string' && isIP(s['ip'].trim()) !== 0 ? s['ip'].trim().toLowerCase() : null;
    const ayar = nesneMi(s['settings']) ? s['settings'] : {};
    sonuc.push({
      uuid, ad: metin(s['name'], token, 160), ip,
      erisilebilir: bayrak(ayar['is_reachable']), kullanilabilir: bayrak(ayar['is_usable']),
    });
  }
  return ham.length > 0 && sonuc.length === 0 ? null : sonuc;
}

/** `GET /servers/{uuid}/resources`: `[{ uuid, type }]`; yalnız uygulama kimlikleri. */
export function kaynaklariAyristir(ham: unknown, token: string): string[] | null {
  if (!Array.isArray(ham)) return null;
  const sonuc = new Set<string>();
  for (const k of ham) {
    if (!nesneMi(k) || (typeof k['type'] === 'string' && !/application/i.test(k['type']))) continue;
    const uuid = kimlik(k['uuid'], token);
    if (uuid !== null) sonuc.add(uuid);
  }
  return [...sonuc];
}

/** `GET /servers/{uuid}/domains`: `[{ ip, domains: [string] }]`. */
export function alanlariAyristir(ham: unknown, token: string): string[] | null {
  if (!Array.isArray(ham)) return null;
  return fqdnListesi(ham.flatMap((g) => (nesneMi(g) && Array.isArray(g['domains']) ? g['domains'] : [])), 500, token);
}

export interface UygulamaGitAlanlari {
  /** Yanıt git alanlarını taşıyor mu (taşımıyorsa ayrıntı okunur). */
  gitVar: boolean;
  repo: string | null;
  dal: string | null;
  buildPack: string | null;
}

export function gitAlanlari(u: unknown, token: string): UygulamaGitAlanlari {
  if (!nesneMi(u)) return { gitVar: false, repo: null, dal: null, buildPack: null };
  const repoHam = metin(u['git_repository'], token, 300);
  return {
    gitVar: 'git_repository' in u,
    repo: repoHam === null ? null : repoNormalize(repoHam),
    dal: metin(u['git_branch'], token, 200),
    buildPack: metin(u['build_pack'], token, 40),
  };
}

/** `GET /applications`: uuid, name, fqdn ve git alanları. */
export function envanterUygulamalari(ham: unknown, token: string): (Omit<EnvanterUygulamasi, 'sunucuUuid' | 'ayrintiAt'> & { gitVar: boolean })[] | null {
  if (!Array.isArray(ham)) return null;
  const sonuc = new Map<string, Omit<EnvanterUygulamasi, 'sunucuUuid' | 'ayrintiAt'> & { gitVar: boolean }>();
  for (const u of ham.slice(0, ENVANTER_UYGULAMA_AZAMI)) {
    if (!nesneMi(u)) continue;
    const uuid = kimlik(u['uuid'], token);
    if (uuid === null) continue;
    const { gitVar, repo, dal, buildPack } = gitAlanlari(u, token);
    sonuc.set(uuid, { uuid, ad: metin(u['name'], token, 160), repo, dal, buildPack, fqdnler: fqdnListesi(u['fqdn'], 32, token), gitVar });
  }
  return ham.length > 0 && sonuc.size === 0 ? null : [...sonuc.values()];
}
