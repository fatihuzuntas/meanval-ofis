// Sahiplik ve bağ sinyalleri (saf; hep tahmin). Kasa fatura FQDN'i → `payer=biz`; A kaydı Coolify sunucu
// IP'sinde → sunucu/hosting `account_owner=biz`; Vercel/Cloudflare → öneri yok, "sor". Paylaşılan IP ya da ad
// benzerliği tek başına bağ kurmaz, yalnız `bag_onerisi` kartı açar (tek IP / iki müşteri: iki ayrı kart).
import { isIP } from 'node:net';
import type { BagVerisi, MusteriBagiTuru, SahiplikVerisi } from '@ofis/contracts';
import { kayitliAlan } from '../kesif/alanAdi.js';
import type { KartTaslagi } from './depo.js';

export interface SinyalHizmeti {
  id: string;
  musteriId: string;
  tur: string;
  tanimlayici: string | null;
  odeyen: 'biz' | 'musteri' | 'bilinmiyor';
  hesapSahibi: 'biz' | 'musteri' | 'bilinmiyor';
  revizyon: number | null;
}

export interface SinyalDnsi {
  a: readonly string[];
  cname: string | null;
}

export interface SinyalUygulamasi {
  panelId: string;
  uuid: string;
  fqdnler: readonly string[];
  repo: string | null;
}

export interface SinyalBagi {
  musteriId: string;
  tur: MusteriBagiTuru;
  deger: string;
  durum: 'oneri' | 'onayli' | 'red';
}

export interface SinyalGirdisi {
  /** Etkin, silinmemiş hizmetler. */
  hizmetler: readonly SinyalHizmeti[];
  baglar: readonly SinyalBagi[];
  /** Kişisel kasadaki fatura FQDN'leri (kilitliyse boş). */
  kasaFqdnleri: readonly string[];
  coolifyIpleri: ReadonlySet<string>;
  uygulamalar: readonly SinyalUygulamasi[];
  /** Keşfin izlediği adlar (paylaşılan IP adayları). */
  adaylar: readonly string[];
  dns: (fqdn: string) => SinyalDnsi | null;
}

// Cloudflare (cloudflare.com/ips-v4) ve Vercel anycast aralıkları: [ağ, önek].
const BULUT_V4: ReadonlyArray<readonly [string, number]> = [
  ['173.245.48.0', 20], ['103.21.244.0', 22], ['103.22.200.0', 22], ['103.31.4.0', 22], ['141.101.64.0', 18],
  ['108.162.192.0', 18], ['190.93.240.0', 20], ['188.114.96.0', 20], ['197.234.240.0', 22], ['198.41.128.0', 17],
  ['162.158.0.0', 15], ['104.16.0.0', 13], ['104.24.0.0', 14], ['172.64.0.0', 13], ['131.0.72.0', 22],
  ['76.76.21.0', 24],
];
const BULUT_CNAME = /(?:^|\.)(?:vercel-dns\.com|vercel\.app|cdn\.cloudflare\.net|pages\.dev)$/;

const v4 = (ip: string): number => ip.split('.').reduce((t, s) => t * 256 + Number(s), 0);

export function bulutMu(d: SinyalDnsi): boolean {
  if (d.cname !== null && BULUT_CNAME.test(d.cname)) return true;
  return d.a.length > 0 && d.a.every((ip) => isIP(ip) === 4 && BULUT_V4.some(([ag, onek]) => {
    const boyut = 2 ** (32 - onek);
    return Math.floor(v4(ip) / boyut) === Math.floor(v4(ag) / boyut);
  }));
}

function sahiplik(h: SinyalHizmeti, sinyal: SahiplikVerisi['sinyal'], alan: SahiplikVerisi['alan'],
  oneri: 'biz' | null, fqdn: string | null, kanit: string): KartTaslagi {
  const mevcut = alan === 'payer' ? h.odeyen : h.hesapSahibi;
  const veri: SahiplikVerisi = {
    tur: 'sahiplik_onerisi', sinyal, alan, oneri, mevcut, fqdn,
    eylem: oneri !== null && h.revizyon !== null ? 'showcase_sahiplik' : 'bilgi',
  };
  return {
    dedupeKey: `sahiplik:${h.id}:${sinyal}:${oneri === null ? 'sor' : `${alan}_${oneri}`}`,
    musteriId: h.musteriId, hizmetId: h.id, varlik: fqdn, veri, kanitOzeti: kanit,
  };
}

function bag(musteriId: string, sinyal: BagVerisi['sinyal'], bagTuru: MusteriBagiTuru, deger: string, fqdn: string | null,
  kanit: string): KartTaslagi {
  const veri: BagVerisi = { tur: 'bag_onerisi', sinyal, eylem: 'yerel_bag', bagTuru, deger, fqdn };
  return { dedupeKey: `bag:${musteriId}:${bagTuru}:${deger}`, musteriId, hizmetId: null, varlik: deger, veri, kanitOzeti: kanit };
}

/** Müşteri başına kayıtlı alanlar: alan_adi tanımlayıcıları + onaylı fqdn bağları. */
export function musteriAlanlari(g: Pick<SinyalGirdisi, 'hizmetler' | 'baglar'>): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  const ekle = (mid: string, f: string | null): void => {
    const alan = f === null ? null : kayitliAlan(f);
    if (alan === null) return;
    const k = m.get(mid) ?? new Set<string>();
    k.add(alan);
    m.set(mid, k);
  };
  for (const h of g.hizmetler) if (h.tur === 'alan_adi') ekle(h.musteriId, h.tanimlayici);
  for (const b of g.baglar) if (b.tur === 'fqdn' && b.durum === 'onayli') ekle(b.musteriId, b.deger);
  return m;
}

export function sinyalKartlari(g: SinyalGirdisi): KartTaslagi[] {
  const kartlar: KartTaslagi[] = [];
  const bagVar = new Set(g.baglar.map((b) => `${b.musteriId}:${b.tur}:${b.deger}`));
  const bagOner = (k: KartTaslagi): void => {
    const v = k.veri;
    if (v.tur === 'bag_onerisi' && k.musteriId !== null && !bagVar.has(`${k.musteriId}:${v.bagTuru}:${v.deger}`)) kartlar.push(k);
  };
  const kasa = new Set(g.kasaFqdnleri.map((f) => f.toLowerCase().replace(/\.$/, '')));
  for (const h of g.hizmetler) {
    if (h.tur === 'alan_adi' && h.tanimlayici !== null && kasa.has(h.tanimlayici) && h.odeyen !== 'biz') {
      kartlar.push(sahiplik(h, 'kasa_fatura', 'payer', 'biz', h.tanimlayici, 'Kasada bu alan için fatura var'));
    }
  }
  const alanlar = musteriAlanlari(g);
  const musteriIpleri = new Map<string, Set<string>>();
  for (const [mid, kume] of alanlar) {
    const dnsler = [...kume].map((a) => [a, g.dns(a)] as const);
    const ipler = new Set(dnsler.flatMap(([, d]) => d?.a ?? []));
    musteriIpleri.set(mid, ipler);
    const coolifyAlani = dnsler.find(([, d]) => d !== null && d.a.some((ip) => g.coolifyIpleri.has(ip)))?.[0] ?? null;
    const bulutAlani = dnsler.find(([, d]) => d !== null && bulutMu(d))?.[0] ?? null;
    for (const h of g.hizmetler) {
      if (h.musteriId !== mid || (h.tur !== 'sunucu' && h.tur !== 'hosting')) continue;
      if (coolifyAlani !== null && h.hesapSahibi !== 'biz') {
        kartlar.push(sahiplik(h, 'coolify_ip', 'account_owner', 'biz', coolifyAlani, 'A kaydı Coolify sunucumuzda'));
      } else if (coolifyAlani === null && bulutAlani !== null && h.hesapSahibi === 'bilinmiyor') {
        kartlar.push(sahiplik(h, 'bulut_ip', 'account_owner', null, bulutAlani, 'Vercel/Cloudflare: hesap sahibi sorulmalı'));
      }
    }
    for (const u of g.uygulamalar) {
      const alt = u.fqdnler.find((f) => { const a = kayitliAlan(f); return a !== null && kume.has(a); });
      if (alt !== undefined) bagOner(bag(mid, 'alt_ad', 'coolify_uygulama', `${u.panelId}:${u.uuid}`, alt, 'Uygulama adı müşteri alanının altında'));
    }
  }
  const onayliUygulamalar = g.baglar.filter((b) => b.tur === 'coolify_uygulama' && b.durum === 'onayli');
  for (const b of onayliUygulamalar) {
    const u = g.uygulamalar.find((x) => `${x.panelId}:${x.uuid}` === b.deger);
    if (u?.repo != null) bagOner(bag(b.musteriId, 'coolify_repo', 'repo', u.repo, null, 'Bağlı Coolify uygulamasının reposu'));
  }
  const sahipli = new Set([...alanlar.values()].flatMap((k) => [...k]));
  for (const f of g.adaylar) {
    const alan = kayitliAlan(f);
    const d = g.dns(f);
    if (alan === null || sahipli.has(alan) || d === null || bulutMu(d)) continue;
    const ipler = d.a.filter((ip) => !g.coolifyIpleri.has(ip));
    for (const [mid, mIpleri] of musteriIpleri) {
      if (ipler.some((ip) => mIpleri.has(ip))) bagOner(bag(mid, 'paylasilan_ip', 'fqdn', f, f, 'Müşteri alanıyla aynı IP'));
    }
  }
  const gorulen = new Set<string>();
  return kartlar.filter((k) => !gorulen.has(k.dedupeKey) && gorulen.add(k.dedupeKey));
}
