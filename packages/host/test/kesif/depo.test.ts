import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { KesifDepo } from '../../src/kesif/depo.js';
import { dbKur } from './ortak.js';

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

describe('KesifDepo', () => {
  it('elle liste ekle/sil; birincil anahtar tekrarı reddeder', () => {
    const depo = new KesifDepo(db);
    depo.elleEkle('b.com', 1);
    depo.elleEkle('a.com', 2);
    expect(depo.elleListe()).toEqual(['a.com', 'b.com']);
    expect(depo.elleVar('a.com')).toBe(true);
    expect(depo.elleSayisi()).toBe(2);
    expect(() => depo.elleEkle('a.com', 3)).toThrow();
    expect(depo.elleSil('a.com')).toBe(true);
    expect(depo.elleSil('a.com')).toBe(false);
  });

  it('hata eski doğrulanmış bitişi silmez; ardışık hata sayılır', () => {
    const depo = new KesifDepo(db);
    depo.sicilYaz('a.com', { durum: 'tamam', bitis: '2026-12-18T00:00:00Z', kayitSirketi: 'K', hata: null }, 10);
    depo.sicilYaz('a.com', { durum: 'hata', bitis: null, kayitSirketi: null, hata: 'zaman_asimi' }, 20);
    depo.sicilYaz('a.com', { durum: 'hata', bitis: null, kayitSirketi: null, hata: 'erisilemedi' }, 30);
    const o = depo.sicilOzeti('a.com');
    expect(o.son).toMatchObject({ durum: 'hata', hata_kodu: 'erisilemedi', gozlem_at: 30 });
    expect(o.dogrulanmis).toMatchObject({ bitis: '2026-12-18T00:00:00Z', kayit_sirketi: 'K', gozlem_at: 10 });
    expect(o.ardisikHata).toBe(2);
    expect(o.sonDurumlar).toEqual(['hata', 'hata', 'tamam']);
    expect(depo.sicilOzeti('yok.com')).toEqual({ son: null, dogrulanmis: null, ardisikHata: 0, sonDurumlar: [] });
  });

  it('.tr whois gözlemi de sicil sayılır; kaynak satırda taşınır', () => {
    const depo = new KesifDepo(db);
    depo.sicilYaz('a.com.tr', { durum: 'tamam', bitis: '2027-08-21T21:00:00Z', kayitSirketi: null, hata: null }, 10, 'whois');
    expect(depo.sicilOzeti('a.com.tr').dogrulanmis).toMatchObject({ kaynak: 'whois', bitis: '2027-08-21T21:00:00Z' });
  });

  it('DNS gözlemi fqdn başına en yenisi; elle silme geçmişi silmez; CHECK kaynak/durum', () => {
    const depo = new KesifDepo(db);
    const g = { fqdn: 'www.a.com', durum: 'tamam' as const, ns: [], mx: [], a: ['1.2.3.4'], aaaa: [], cname: null, ipGrubu: '1.2.3.4' };
    depo.dnsYaz('a.com', g, 5);
    depo.dnsYaz('a.com', { ...g, a: ['5.6.7.8'], ipGrubu: '5.6.7.8' }, 6);
    expect(depo.dnsSon('www.a.com')).toMatchObject({ a_json: '["5.6.7.8"]', ip_grubu: '5.6.7.8', gozlem_at: 6 });
    depo.elleEkle('a.com', 1);
    depo.elleSil('a.com');
    expect(depo.sonGozlemAt()).toBe(6);
    expect(() => db.run("INSERT INTO kesif_gozlemi(fqdn, kayitli_alan, kaynak, durum, gozlem_at) VALUES ('a', 'a', 'ftp', 'tamam', 1)")).toThrow();
    expect(() => db.run("INSERT INTO kesif_gozlemi(fqdn, kayitli_alan, kaynak, durum, gozlem_at) VALUES ('a', 'a', 'whois', 'bekliyor', 1)")).toThrow();
  });
});
