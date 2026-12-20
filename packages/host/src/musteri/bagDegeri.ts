// Müşteri bağı değer normalizasyonu (saf). proje: ofis.yaml kimliği · repo: `sahip/ad` küçük harf ·
// coolify_uygulama: `<panelId>:<uuid>` · klasor: mutlak yol · fqdn: `alanAdiNormalize` · panel: serbest etiket
// (≤120; URL kimlik bilgisi ve parola reddedilir). Geçersiz girdi null döner.
import { posix } from 'node:path';
import { OrtamKimligiSemasi, type MusteriBagiTuru } from '@ofis/contracts';
import { alanAdiNormalize } from '../kesif/alanAdi.js';

const REPO = /^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9._-]{1,100}$/;
const UUID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const SIR_IPUCU = /(parola|password|passwd|şifre|sifre|token|secret|api[_-]?key)\s*[:=]/i;
const KONTROL = /[\p{Cc}]/u;

/** GitHub biçimleri: `sahip/ad`, https URL'si, `git@github.com:sahip/ad.git`; yoksa null. */
export function repoNormalize(ham: string): string | null {
  let yol = ham.trim();
  const ssh = /^git@github\.com:(.+)$/i.exec(yol);
  if (ssh?.[1] !== undefined) yol = ssh[1];
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(yol)) {
    try {
      const u = new URL(yol);
      if (u.hostname.toLowerCase() !== 'github.com' || u.username !== '' || u.password !== '' || u.search !== '') return null;
      yol = u.pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  }
  const temiz = yol.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
  return REPO.test(temiz) && !temiz.split('/').some((p) => p === '.' || p === '..') ? temiz : null;
}

function panelEtiketi(ham: string): string | null {
  const t = ham.trim();
  if (t === '' || t.length > 120 || KONTROL.test(t) || SIR_IPUCU.test(t)) return null;
  for (const parca of t.split(/\s+/)) {
    if (!parca.includes('://')) continue;
    try {
      const u = new URL(parca);
      if (u.username !== '' || u.password !== '') return null;
    } catch {
      // URL değilse serbest metin.
    }
  }
  return t;
}

function klasor(ham: string): string | null {
  const t = ham.trim();
  if (!t.startsWith('/') || t.length > 1024 || KONTROL.test(t)) return null;
  const n = posix.normalize(t);
  return n.length > 1 ? n.replace(/\/+$/, '') : null;
}

function coolifyUygulamasi(ham: string): string | null {
  const [panel, uuid, fazla] = ham.trim().split(':');
  if (panel === undefined || uuid === undefined || fazla !== undefined) return null;
  return OrtamKimligiSemasi.safeParse(panel).success && panel.length <= 64 && UUID.test(uuid) ? `${panel}:${uuid}` : null;
}

export function bagDegeriNormalize(tur: MusteriBagiTuru, ham: string): string | null {
  switch (tur) {
    case 'proje': {
      const t = ham.trim();
      return OrtamKimligiSemasi.safeParse(t).success && t.length <= 100 ? t : null;
    }
    case 'repo': return repoNormalize(ham);
    case 'coolify_uygulama': return coolifyUygulamasi(ham);
    case 'klasor': return klasor(ham);
    case 'fqdn': return alanAdiNormalize(ham);
    case 'panel': return panelEtiketi(ham);
  }
}
