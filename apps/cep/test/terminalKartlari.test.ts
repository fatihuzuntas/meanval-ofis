import { describe, expect, it } from 'vitest';
import type { IsKarti } from '../src/cekirdek/durum.js';
import { ESKI_KART_MS, terminalKartlariUygula } from '../src/cekirdek/terminalKartlari.js';

const T1 = '11111111-1111-4111-8111-111111111111';
const SIMDI = 1_800_000_000_000;
const kart = (ek: Partial<IsKarti> = {}): IsKarti => ({
  islemId: 'k'.repeat(22), metin: 'İş', durum: 'mac_aldi', gorevId: T1, olaylar: [], olusturuldu: SIMDI, guncellendi: SIMDI, ...ek,
});

describe('terminal iş kartları', () => {
  it('terminaller alanı yoksa kartlara dokunmaz', () => {
    const isler = [kart({ guncellendi: 0 })];
    expect(terminalKartlariUygula(isler, undefined, SIMDI)).toBe(isler);
  });

  it('satır durumu karta yansır ve kart terminal olarak işaretlenir', () => {
    const [c] = terminalKartlariUygula([kart()], [{ termId: T1, durum: 'yanitBekliyor' }], SIMDI);
    expect(c).toMatchObject({ durum: 'calisiyor', terminal: true });
    const [b] = terminalKartlariUygula([c!], [{ termId: T1, durum: 'bitti' }], SIMDI);
    expect(b).toMatchObject({ durum: 'bitti', kod: 'terminal_bitti' });
    const [k] = terminalKartlariUygula([c!], [{ termId: T1, durum: 'kesildi' }], SIMDI);
    expect(k).toMatchObject({ durum: 'iptal', kod: 'terminal_kesildi' });
    const [o] = terminalKartlariUygula([c!], [{ termId: T1, durum: 'onayBekliyor' }], SIMDI);
    expect(o?.durum).toBe('onay_bekliyor');
  });

  it('bitmiş terminal yeniden çalışınca kart yeniden açılır, kod düşer', () => {
    const [c] = terminalKartlariUygula([kart({ terminal: true, durum: 'bitti', kod: 'terminal_kapandi' })], [{ termId: T1, durum: 'calisiyor' }], SIMDI);
    expect(c?.durum).toBe('calisiyor');
    expect(c?.kod).toBeUndefined();
  });

  it('listeden düşen süren terminal kartı kapandı olur; bitmiş kart değişmez', () => {
    const [c] = terminalKartlariUygula([kart({ terminal: true, durum: 'calisiyor' })], [], SIMDI);
    expect(c).toMatchObject({ durum: 'bitti', kod: 'terminal_kapandi' });
    const isler = [kart({ terminal: true, durum: 'iptal', kod: 'terminal_kesildi' })];
    expect(terminalKartlariUygula(isler, [], SIMDI)).toBe(isler);
  });

  it('eski sürümden kalma mac_aldi kartı 10 dk sonra kapanır; yeni ya da is.durum almış kart beklemede kalır', () => {
    const eski = kart({ guncellendi: SIMDI - ESKI_KART_MS - 1 });
    expect(terminalKartlariUygula([eski], [], SIMDI)[0]).toMatchObject({ durum: 'bitti', terminal: true });
    const yeni = [kart({ guncellendi: SIMDI - 1000 })];
    expect(terminalKartlariUygula(yeni, [], SIMDI)).toBe(yeni);
    const orkestra = [kart({ guncellendi: 0, baslik: 'Planlı' })];
    expect(terminalKartlariUygula(orkestra, [], SIMDI)).toBe(orkestra);
    const gorevsiz = [kart({ gorevId: undefined, guncellendi: 0 })];
    expect(terminalKartlariUygula(gorevsiz, [], SIMDI)).toBe(gorevsiz);
  });
});
