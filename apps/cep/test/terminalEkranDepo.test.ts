// Canlı terminal ekranı Cep'te: işleyici ekranı bellek deposuna yazar (önbelleğe değil); kayıt modunda ve eski
// modRev'de atar, kayıt modu açılınca depo temizlenir.
import type { MacYuk } from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';
import { DurumDeposu } from '../src/cekirdek/durum.js';
import { GidenKutusu } from '../src/cekirdek/gidenKutusu.js';
import { GelenIsleyici } from '../src/cekirdek/isleyici.js';
import { SifreliOnbellek } from '../src/cekirdek/onbellek.js';
import { TerminalEkranDeposu } from '../src/cekirdek/terminalEkran.js';
import { eslenmisDepo, macKur, macZarfi } from './sahte.js';

const SIMDI = 1_800_000_000_000;
const T = '12345678-1234-1234-1234-123456789abc';
const ekranYuku = (modRev: number, satirlar = ['❯ 1. Yes']): MacYuk => ({ tur: 'terminal.ekran', modRev, termId: T, satirlar, sutun: 80, zaman: SIMDI });

async function kur() {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const yazimlar: string[] = [];
  const asilYaz = e.depo.onbellekYaz.bind(e.depo);
  e.depo.onbellekYaz = async (ad, kayit) => { yazimlar.push(ad); await asilYaz(ad, kayit); };
  const anahtar = await e.depo.onbellekAnahtariAl();
  if (anahtar === null) throw new Error('anahtar yok');
  const durum = new DurumDeposu();
  const giden = new GidenKutusu({ depo: e.depo, saat: () => SIMDI, isTtlSaat: () => 72, tasiyici: { wsGonder: () => false, httpGonder: async () => undefined } });
  const ekran = new TerminalEkranDeposu();
  const isleyici = new GelenIsleyici({ depo: e.depo, durum, onbellek: new SifreliOnbellek(e.depo, anahtar), giden, saat: () => SIMDI, ekran });
  let sira = 0;
  const gonder = async (y: MacYuk) => isleyici.isle(await macZarfi(mac, { cihazId: e.cihazId, telX: e.tel.x.acik }, y, { sira: ++sira, zaman: SIMDI }));
  return { durum, ekran, gonder, yazimlar };
}

describe('terminal.ekran işleyici', () => {
  it('ekranı bellek deposuna yazar, önbelleğe dokunmaz', async () => {
    const k = await kur();
    expect(await k.gonder(ekranYuku(0))).toMatchObject({ sonuc: 'uygulandi', tur: 'terminal.ekran' });
    expect(k.ekran.al(T)?.satirlar).toEqual(['❯ 1. Yes']);
    expect(k.yazimlar).toEqual([]);
  });

  it('kayıt modu açılınca depo temizlenir, açıkken gelen ekran ve eski modRev atılır', async () => {
    const k = await kur();
    await k.gonder(ekranYuku(0));
    await k.gonder({ tur: 'kayit.modu', modRev: 2, acik: true });
    expect(k.ekran.al(T)).toBeUndefined();
    expect(await k.gonder(ekranYuku(2))).toMatchObject({ sonuc: 'atildi' });
    await k.gonder({ tur: 'kayit.modu', modRev: 3, acik: false });
    expect(await k.gonder(ekranYuku(2))).toMatchObject({ sonuc: 'atildi', neden: 'eski_modrev' });
    expect(await k.gonder(ekranYuku(3, ['yeni']))).toMatchObject({ sonuc: 'uygulandi' });
    expect(k.ekran.al(T)?.satirlar).toEqual(['yeni']);
  });

  it('kaydı olmayan işlemin sonucu önbelleğe yazmaz', async () => {
    const k = await kur();
    await k.gonder({ tur: 'islem.sonuc', modRev: 0, islemId: 'abcdefghijklmnopqrstuv', durum: 'tamam' });
    expect(k.yazimlar).toEqual([]);
  });
});
