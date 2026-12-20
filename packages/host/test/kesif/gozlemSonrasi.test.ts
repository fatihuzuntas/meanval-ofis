import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import type { KesifAnligi } from '../../src/kesif/depo.js';
import { KesifServisi } from '../../src/kesif/servis.js';
import { WhoisToplayici } from '../../src/kesif/whois.js';
import { dbKur, SIMDI, taramaBitir } from './ortak.js';

const ORNEK = readFileSync(new URL('./fixtures/whois-tr-ornek.txt', import.meta.url), 'utf8');

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

describe('keşif: whois kaynağı ve gözlem sonrası geri çağrısı', () => {
  it('.tr alanı whois ile taranır, kaynak whois görünür; geri çağrı önceki ↔ yeni anlığı alır', async () => {
    const cagrilar: { alan: string; onceki: KesifAnligi; yeni: KesifAnligi }[] = [];
    const servis = new KesifServisi({
      db, kaynak: () => ({ etkin: null, coolify: [] }), saat: () => SIMDI,
      sicilToplayicilar: [new WhoisToplayici({ sorgula: async () => ORNEK })],
      dns: { topla: async (fqdn) => ({ fqdn, durum: 'tamam', ns: ['ns1.google.com'], a: [], aaaa: [], mx: [], cname: null, ipGrubu: null }) },
      gozlemSonrasi: (aday, onceki, yeni) => { cagrilar.push({ alan: aday.alan, onceki, yeni }); },
    });
    servis.alanEkle({ alan: 'google.com.tr' });
    await taramaBitir(servis);
    const [satir] = servis.liste().alanlar;
    expect(satir?.sicil).toMatchObject({ durum: 'tamam', kaynak: 'whois', bitisGun: '2027-08-22' });
    expect(cagrilar).toHaveLength(1);
    expect(cagrilar[0]?.onceki.sicil.son).toBeNull();
    expect(cagrilar[0]?.yeni.sicil.dogrulanmis).toMatchObject({ kaynak: 'whois', bitis: '2027-08-21T21:00:00Z' });
    expect(cagrilar[0]?.yeni.dns.get('google.com.tr')?.ns_json).toBe('["ns1.google.com"]');
  });

  it('geri çağrı hatası taramayı bozmaz', async () => {
    const servis = new KesifServisi({
      db, kaynak: () => ({ etkin: null, coolify: [] }), saat: () => SIMDI,
      sicilToplayicilar: [new WhoisToplayici({ sorgula: async () => ORNEK })],
      dns: { topla: async (fqdn) => ({ fqdn, durum: 'tamam', ns: [], a: [], aaaa: [], mx: [], cname: null, ipGrubu: null }) },
      gozlemSonrasi: () => { throw new Error('kart hatası'); },
    });
    servis.alanEkle({ alan: 'google.com.tr' });
    await taramaBitir(servis);
    expect(servis.liste().alanlar[0]?.sicil.durum).toBe('tamam');
  });

  it('kart üretimi kesilirse taban ilerlemez; sonraki tarama aynı farkı yeniden karşılaştırır', async () => {
    let govde = ORNEK;
    let patlat = false;
    const cagrilar: { onceki: KesifAnligi; yeni: KesifAnligi }[] = [];
    const servis = new KesifServisi({
      db, kaynak: () => ({ etkin: null, coolify: [] }), saat: () => SIMDI,
      sicilToplayicilar: [new WhoisToplayici({ sorgula: async () => govde })],
      dns: { topla: async (fqdn) => ({ fqdn, durum: 'tamam', ns: [], a: [], aaaa: [], mx: [], cname: null, ipGrubu: null }) },
      gozlemSonrasi: (_aday, onceki, yeni) => {
        if (patlat) throw new Error('kart hatası');
        cagrilar.push({ onceki, yeni });
      },
    });
    servis.alanEkle({ alan: 'google.com.tr' });
    await taramaBitir(servis);
    govde = ORNEK.replace('2027-Aug-22', '2028-Aug-22');
    patlat = true;
    servis.tara();
    await taramaBitir(servis);
    patlat = false;
    servis.tara();
    await taramaBitir(servis);
    expect(cagrilar).toHaveLength(2);
    expect(cagrilar[1]?.onceki.sicil.dogrulanmis?.bitis).toBe('2027-08-21T21:00:00Z');
    expect(cagrilar[1]?.yeni.sicil.dogrulanmis?.bitis).toBe('2028-08-21T21:00:00Z');
  });
});
