// DNS toplayıcısı: kayıtlı alan için NS, MX, A, AAAA; alt ad için A, AAAA, CNAME. HTTP yok.
// ENOTFOUND/ENODATA boş sonuçtur; sorguların hepsi başka nedenle düşerse gözlem `hata` olur.
// Özel adrese çözülen kayıt reddedilmez, veri olarak saklanır. İptal sorguyu beklemeden keser.
import type { DnsCozucu } from '../ag/kesifDns.js';
import { iptalle } from '../ag/kesifKapisi.js';

export interface DnsGozlemi {
  fqdn: string;
  durum: 'tamam' | 'bulunamadi' | 'hata';
  ns: string[];
  mx: string[];
  a: string[];
  aaaa: string[];
  cname: string | null;
  ipGrubu: string | null;
}

type Sonuc = { tur: 'veri'; liste: string[] } | { tur: 'yok' } | { tur: 'hata' };

const LISTE_AZAMI = 16;
const BOS_KODLAR = new Set(['ENOTFOUND', 'ENODATA']);

const hataKoduAl = (h: unknown): string | null => {
  if (typeof h !== 'object' || h === null || !('code' in h)) return null;
  return typeof h.code === 'string' ? h.code : null;
};

async function sor(fn: () => Promise<string[]>, uzunluk: number): Promise<Sonuc> {
  try {
    const liste = [...new Set((await fn()).map((s) => s.toLowerCase().replace(/\.$/, '')))]
      .filter((s) => s !== '' && s.length <= uzunluk).sort().slice(0, LISTE_AZAMI);
    return { tur: 'veri', liste };
  } catch (hata) {
    return BOS_KODLAR.has(hataKoduAl(hata) ?? '') ? { tur: 'yok' } : { tur: 'hata' };
  }
}

const liste = (s: Sonuc): string[] => (s.tur === 'veri' ? s.liste : []);

/** Barınma grubu: sıralı A (yoksa AAAA) listesi, ',' ile birleşik; ikisi de yoksa null. */
export function ipGrubu(a: readonly string[], aaaa: readonly string[]): string | null {
  const secilen = a.length > 0 ? a : aaaa;
  if (secilen.length === 0) return null;
  return [...secilen].sort().join(',').slice(0, 200);
}

export class DnsToplayici {
  constructor(private readonly cozucu: DnsCozucu) {}

  /** `kayitli` true ise kayıtlı alan (NS, MX, A, AAAA), değilse alt ad (A, AAAA, CNAME). İptalde sinyal nedeniyle düşer. */
  async topla(fqdn: string, kayitli: boolean, sinyal?: AbortSignal): Promise<DnsGozlemi> {
    const c = this.cozucu;
    const kes = (fn: () => Promise<string[]>) => async (): Promise<string[]> => {
      if (sinyal === undefined) return fn();
      sinyal.throwIfAborted();
      return iptalle(fn(), sinyal);
    };
    const s = async (fn: () => Promise<string[]>, uzunluk: number): Promise<Sonuc> => {
      const sonuc = await sor(kes(fn), uzunluk);
      sinyal?.throwIfAborted();
      return sonuc;
    };
    const a = await s(() => c.a(fqdn), 45);
    const aaaa = await s(() => c.aaaa(fqdn), 45);
    const ek = kayitli
      ? [await s(() => c.ns(fqdn), 253), await s(() => c.mx(fqdn), 253)]
      : [await s(() => c.cname(fqdn), 253)];
    const hepsi = [a, aaaa, ...ek];
    const [ns, mx, cname] = kayitli ? [ek[0], ek[1], undefined] : [undefined, undefined, ek[0]];
    const durum = hepsi.every((s) => s.tur === 'hata') ? 'hata'
      : hepsi.every((s) => s.tur !== 'veri' || s.liste.length === 0) ? 'bulunamadi' : 'tamam';
    const aListe = liste(a);
    const aaaaListe = liste(aaaa);
    return {
      fqdn, durum,
      ns: ns === undefined ? [] : liste(ns),
      mx: mx === undefined ? [] : liste(mx),
      a: aListe, aaaa: aaaaListe,
      cname: cname === undefined ? null : (liste(cname)[0] ?? null),
      ipGrubu: ipGrubu(aListe, aaaaListe),
    };
  }
}
