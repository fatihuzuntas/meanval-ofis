import { describe, expect, it } from 'vitest';
import type { DnsCozucu } from '../../src/ag/kesifDns.js';
import { DnsToplayici, ipGrubu } from '../../src/kesif/dnsToplayici.js';

const kodlu = (code: string): Error => Object.assign(new Error(code), { code });

function cozucu(tablo: Partial<Record<keyof DnsCozucu, Record<string, string[] | Error>>>): DnsCozucu {
  const sor = (tur: keyof DnsCozucu) => async (ad: string): Promise<string[]> => {
    const d = tablo[tur]?.[ad];
    if (d === undefined) throw kodlu('ENODATA');
    if (d instanceof Error) throw d;
    return d;
  };
  return { ns: sor('ns'), mx: sor('mx'), a: sor('a'), aaaa: sor('aaaa'), cname: sor('cname') };
}

describe('DnsToplayici', () => {
  it('kayıtlı alan: NS, MX, A, AAAA; ipGrubu sıralı ve kararlı', async () => {
    const t = new DnsToplayici(cozucu({
      ns: { 'ornek.com': ['NS2.Ornek.net.', 'ns1.ornek.net'] }, mx: { 'ornek.com': ['mx.ornek.com'] },
      a: { 'ornek.com': ['5.6.7.8', '1.2.3.4', '10.0.0.1'] }, aaaa: { 'ornek.com': ['2606:4700::1'] },
    }));
    const g = await t.topla('ornek.com', true);
    expect(g).toEqual({
      fqdn: 'ornek.com', durum: 'tamam', ns: ['ns1.ornek.net', 'ns2.ornek.net'], mx: ['mx.ornek.com'],
      a: ['1.2.3.4', '10.0.0.1', '5.6.7.8'], aaaa: ['2606:4700::1'], cname: null, ipGrubu: '1.2.3.4,10.0.0.1,5.6.7.8',
    });
    expect(ipGrubu(['5.6.7.8', '1.2.3.4'], [])).toBe(ipGrubu(['1.2.3.4', '5.6.7.8'], ['::1']));
    expect(ipGrubu([], ['2606::1'])).toBe('2606::1');
    expect(ipGrubu([], [])).toBeNull();
  });

  it('alt ad: A, AAAA, CNAME; ENOTFOUND/ENODATA boş sonuç', async () => {
    const t = new DnsToplayici(cozucu({ cname: { 'www.ornek.com': ['ornek.com.'] }, a: { 'www.ornek.com': kodlu('ENOTFOUND') } }));
    expect(await t.topla('www.ornek.com', false)).toMatchObject({ durum: 'tamam', cname: 'ornek.com', a: [], ns: [], ipGrubu: null });
    expect(await t.topla('yok.ornek.com', false)).toMatchObject({ durum: 'bulunamadi' });
  });

  it('dört sorgu da başka nedenle düşerse hata', async () => {
    const hata = kodlu('ETIMEOUT');
    const t = new DnsToplayici(cozucu({
      ns: { 'ornek.com': hata }, mx: { 'ornek.com': hata }, a: { 'ornek.com': hata }, aaaa: { 'ornek.com': hata },
    }));
    expect((await t.topla('ornek.com', true)).durum).toBe('hata');
  });

  it('kapanış asılı sorguyu keser; sonraki sorgular başlamaz', async () => {
    const sorgular: string[] = [];
    const asili = (tur: string) => (): Promise<string[]> => { sorgular.push(tur); return new Promise(() => undefined); };
    const t = new DnsToplayici({ ns: asili('ns'), mx: asili('mx'), a: asili('a'), aaaa: asili('aaaa'), cname: asili('cname') });
    const kapanis = new AbortController();
    const p = t.topla('ornek.com', true, kapanis.signal);
    setTimeout(() => kapanis.abort(new Error('kapanis')), 5);
    await expect(p).rejects.toThrow('kapanis');
    expect(sorgular).toEqual(['a']);
  });
});
