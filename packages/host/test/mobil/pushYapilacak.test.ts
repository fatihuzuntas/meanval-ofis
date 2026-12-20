// Açık yapılacaklar push planına takvim türüyle girer: metin nötr, açık alanlar tek tip, tamamlanan düşer.
import { describe, expect, it } from 'vitest';
import { ucAnahtariUret, type IstemciCercevesi } from '@ofis/mobil-protokol';
import type { CihazSatiri } from '../../src/mobil/depo.js';
import { duzPlanUret, pushKimlikUreticisi, PushPlanlayici, type PushKaynaklari } from '../../src/mobil/pushPlan.js';
import { BASLANGIC } from './sahteRole.js';

type Yapilacak = { gun: string | null; saat: string | null; baslik?: string };

const SEC = { ilac: true, takvim: true, vade: true, ufukGun: 7 };

function kaynakKur(yapilacaklar: Yapilacak[] | null): PushKaynaklari {
  return {
    kasaKilitli: () => false,
    ilac: () => [{ fireId: '11111111-1111-4111-8111-111111111111', planId: 'p', revizyon: 1, zaman: BASLANGIC + 3_600_000, ornekZamani: BASLANGIC + 3_600_000, dilim: 'sabah' }],
    ilacAyar: () => ({ gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 2 }),
    takvim: () => [{ baslangic: BASLANGIC + 7_200_000, tumGun: false }],
    vadeler: () => ['2026-11-25'],
    erteleSayisi: () => 0,
    ...(yapilacaklar === null ? {} : { yapilacak: () => yapilacaklar }),
  };
}

async function uretici(): Promise<ReturnType<typeof pushKimlikUreticisi>> {
  const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
  const cihaz: CihazSatiri = { id: 'c', edPub: '', xPub: (await ucAnahtariUret('X25519')).acik, durum: 'etkin', eslendi: 1, iptal: null, push: null };
  return pushKimlikUreticisi(mac, cihaz);
}

const yapilacakOgeleri = <T extends { duz: { etiket: string } }>(p: T[]): T[] => p.filter((o) => o.duz.etiket.startsWith('yapilacak-'));

describe('push planı yapılacaklar', () => {
  // BASLANGIC = 2026-11-23 11:00 İstanbul.
  const liste: Yapilacak[] = [
    { gun: '2026-11-23', saat: '14:30', baslik: 'KANARYA-1' },
    { gun: '2026-11-24', saat: null, baslik: 'KANARYA-2' },
    { gun: '2026-11-24', saat: null, baslik: 'KANARYA-3' },
  ];

  it('saatli öğe kendi anında, saatsizler 09:00 İstanbul tek toplu öğede; hepsi takvim türü', async () => {
    const p = yapilacakOgeleri(await duzPlanUret(kaynakKur(liste), SEC, BASLANGIC, await uretici()));
    expect(p).toHaveLength(2);
    const saatli = p.find((o) => o.duz.zaman === Date.parse('2026-11-23T11:30:00Z'));
    expect(saatli?.duz).toMatchObject({ tur: 'takvim', baslik: 'Yapılacak', govde: 'Yapılacak · 14:30' });
    const toplu = p.find((o) => o.duz.zaman === Date.parse('2026-11-24T06:00:00Z'));
    expect(toplu?.duz).toMatchObject({ tur: 'takvim', baslik: 'Yapılacak', govde: 'Bugün 2 yapılacak', etiket: 'yapilacak-2026-11-24' });
    for (const o of p) expect(o.duz.tur).toBe('takvim');
  });

  it('geçersiz vade saati (24:00, 9:0) bildirim üretmez; 00:00 ve 23:59 kendi gününde', async () => {
    const saatler: Yapilacak[] = ['24:00', '9:0', '00:00', '23:59'].map((saat) => ({ gun: '2026-11-24', saat }));
    const p = yapilacakOgeleri(await duzPlanUret(kaynakKur(saatler), SEC, BASLANGIC, await uretici()));
    expect(p.map((o) => o.duz.zaman).sort()).toEqual([Date.parse('2026-11-23T21:00:00Z'), Date.parse('2026-11-24T20:59:00Z')]);
  });

  it('başlık, gövde ve etiket öğe metnini taşımaz', async () => {
    const plan = await duzPlanUret(kaynakKur(liste), SEC, BASLANGIC, await uretici());
    expect(JSON.stringify(plan)).not.toContain('KANARYA');
  });

  it('açık alanlar ilaç/takvim/vade öğeleriyle tek küme', async () => {
    const plan = await duzPlanUret(kaynakKur(liste), SEC, BASLANGIC, await uretici());
    expect(plan.map((o) => o.duz.etiket.split('-')[0]).sort()).toEqual(['ilac', 'takvim', 'vade', 'yapilacak', 'yapilacak']);
    expect(new Set(plan.map((o) => JSON.stringify([o.ttlSn, o.aciliyet, o.ertele]))).size).toBe(1);
  });

  it('tamamlanan öğe sonraki planda yok; sayı değişince kimlik değişir', async () => {
    const u = await uretici();
    const once = yapilacakOgeleri(await duzPlanUret(kaynakKur(liste), SEC, BASLANGIC, u));
    const sonra = yapilacakOgeleri(await duzPlanUret(kaynakKur([liste[1]!]), SEC, BASLANGIC, u));
    expect(sonra).toHaveLength(1);
    expect(sonra[0]!.duz.govde).toBe('Bugün 1 yapılacak');
    const eskiToplu = once.find((o) => o.duz.etiket === 'yapilacak-2026-11-24');
    expect(sonra[0]!.duz.pushId).not.toBe(eskiToplu?.duz.pushId);
    const ayni = yapilacakOgeleri(await duzPlanUret(kaynakKur(liste), SEC, BASLANGIC, u));
    expect(ayni.map((o) => o.duz.pushId)).toEqual(once.map((o) => o.duz.pushId));
  });

  it('takvim seçimi kapalıyken yapılacak yok; kaynak yoksa plan eskisiyle aynı', async () => {
    const u = await uretici();
    expect(yapilacakOgeleri(await duzPlanUret(kaynakKur(liste), { ...SEC, takvim: false }, BASLANGIC, u))).toEqual([]);
    const kaynaksiz = await duzPlanUret(kaynakKur(null), SEC, BASLANGIC, u);
    const bos = await duzPlanUret(kaynakKur([]), SEC, BASLANGIC, u);
    expect(kaynaksiz).toEqual(bos);
    expect(kaynaksiz.map((o) => o.duz.etiket.split('-')[0]).sort()).toEqual(['ilac', 'takvim', 'vade']);
  });

  it('günü olmayan ve vadesi geçmiş öğe push üretmez', async () => {
    const p = await duzPlanUret(kaynakKur([
      { gun: null, saat: null }, { gun: '2026-11-22', saat: null }, { gun: '2026-11-23', saat: '10:00' }, { gun: '2026-11-23', saat: null },
    ]), SEC, BASLANGIC, await uretici());
    expect(yapilacakOgeleri(p)).toEqual([]);
  });

  it('kasa kilitliyken plan gönderilmez', async () => {
    const mac = { x: await ucAnahtariUret('X25519'), ed: await ucAnahtariUret('Ed25519') };
    const gonderilen: IstemciCercevesi[] = [];
    const p = new PushPlanlayici({
      kaynaklar: { ...kaynakKur(liste), kasaKilitli: () => true }, anahtarlar: async () => mac, secim: () => SEC,
      gonder: (c) => { gonderilen.push(c); return true; }, saat: () => BASLANGIC, log: () => undefined,
    });
    const cihaz: CihazSatiri = {
      id: 'c', edPub: '', xPub: (await ucAnahtariUret('X25519')).acik, durum: 'etkin', eslendi: 1, iptal: null,
      push: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'x', auth: 'y' },
    };
    await p.yenile(cihaz, true);
    expect(gonderilen).toEqual([]);
  });
});
