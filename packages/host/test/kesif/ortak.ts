// Keşif testleri için ortak kurulum: bellek içi DB, enjekte saat, sahte RDAP kapısı ve sahte DNS.
import type { Olay } from '@ofis/contracts';
import { KesifAgHatasi, type KesifJsonYaniti } from '../../src/ag/kesifKapisi.js';
import type { DnsCozucu } from '../../src/ag/kesifDns.js';
import { dbAc, type Db } from '../../src/db.js';
import { DnsToplayici } from '../../src/kesif/dnsToplayici.js';
import type { AdayGirdisi } from '../../src/kesif/kaynaklar.js';
import { RdapToplayici } from '../../src/kesif/rdap.js';
import { KesifServisi } from '../../src/kesif/servis.js';
import { migrationUygula } from '../../src/migrations/index.js';

/** 24 Kas 2026 12:00 İstanbul. */
export const SIMDI = Date.parse('2026-11-24T09:00:00Z');

export function dbKur(): Db {
  const db = dbAc(':memory:');
  migrationUygula(db);
  return db;
}

/** `alan` verilirse yanıt o alanın domain nesnesidir; sahte kapı vermeyenleri sorgulanan alana bağlar. */
export const rdapYaniti = (bitis: string, sirket = 'Örnek Kayıt', alan?: string): unknown => ({
  ...(alan === undefined ? {} : { objectClassName: 'domain', ldhName: alan }),
  events: [{ eventAction: 'expiration', eventDate: bitis }],
  entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', sirket]]] }],
});

/** JSON gövdesi, `KesifAgHatasi` ya da 404. */
export type RdapCevabi = unknown;

export const sahteDns: DnsCozucu = {
  ns: async () => ['ns1.ornek.net'],
  mx: async () => [],
  a: async () => ['93.184.216.34'],
  aaaa: async () => [],
  cname: async () => [],
};

export interface Kurulum {
  servis: KesifServisi;
  urller: string[];
  olaylar: Olay[];
  saat: { simdi: number };
  rdap: Map<string, RdapCevabi>;
  kaynak: Omit<AdayGirdisi, 'elle'>;
}

export function servisKur(db: Db, kaynak: Omit<AdayGirdisi, 'elle'> = { etkin: null, coolify: [] }): Kurulum {
  const urller: string[] = [];
  const olaylar: Olay[] = [];
  const saat = { simdi: SIMDI };
  const rdap = new Map<string, RdapCevabi>();
  const kapi = {
    jsonGetir: async (url: string): Promise<KesifJsonYaniti> => {
      urller.push(url);
      const alan = url.slice(url.lastIndexOf('/') + 1);
      const c = rdap.get(alan);
      if (c instanceof KesifAgHatasi) throw c;
      if (c === undefined || c === 404) return { durum: 404, govde: null, sonUrl: url };
      const kimliksiz = typeof c === 'object' && c !== null && !('objectClassName' in c);
      return { durum: 200, govde: kimliksiz ? { objectClassName: 'domain', ldhName: alan, ...c } : c, sonUrl: url };
    },
  };
  const ref: Kurulum = {
    servis: new KesifServisi({
      db, kaynak: () => ref.kaynak,
      sicilToplayicilar: [new RdapToplayici({ kapi, saat: () => saat.simdi, bekle: async () => undefined })],
      dns: new DnsToplayici(sahteDns), yazici: { yaz: (o) => { olaylar.push(o); } }, saat: () => saat.simdi,
    }),
    urller, olaylar, saat, rdap, kaynak,
  };
  return ref;
}

/** Süren taramayı (ve ardından başlayan bekleyeni) bitirir. */
export async function taramaBitir(servis: KesifServisi): Promise<void> {
  for (let i = 0; i < 5 && servis.suren !== null; i += 1) await servis.suren;
}
