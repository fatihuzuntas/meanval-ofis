import { describe, expect, it } from 'vitest';
import { NetlestirmeKartiSemasi, NetlestirmeKartSonucuSemasi, type NetlestirmeKarti, type NetlestirmeUye } from '@ofis/contracts';
import { kartiSigdir, kartliSonucuSigdir, NETLESTIRME_KART_BAYT_BUTCESI } from '../../src/netlestirme/butce.js';

const AN = Date.parse('2026-11-25T09:00:00.000Z');

const uye = (i: number): NetlestirmeUye => ({
  anahtar: `klasor:/p/${String(i).padStart(4, '0')}${'x'.repeat(900)}`, tur: 'klasor', durum: 'acik', siraPuani: 200,
  yenidenAcildi: false, elemeNedeni: null,
  kanit: {
    etiket: 'e'.repeat(300), repo: null, fqdnler: Array.from({ length: 32 }, (_, n) => `${'a'.repeat(240)}${n}.ornek.com`),
    yerelYol: `/${'y'.repeat(1000)}`, panelId: null, uygulamaUuid: null, canli: false, bitisGun: null, bitisKaynagi: null,
    bitisDogrulamaAt: null, kayitSirketi: null, aKayitlari: [], musteriId: null, projeId: null, kurumId: null,
    ortakRepo: false, worktreeMi: false,
  },
});

const kart = (n: number): NetlestirmeKarti => ({
  kume: 'klasor:/p/0000', revizyon: 1, durum: 'taslak', uyeler: Array.from({ length: n }, (_, i) => uye(i)),
  ilgiliOlabilir: [], oneriler: { iliski: null, kasaFaturaFqdnleri: [], coolifyBizimSunucu: false, bulutBarindirma: false },
  taslak: { kimin: null, iliski: null, isDurumu: 'bilmiyorum', varliklar: [], baglar: [], sonraSor: [], not: '' },
  onizleme: null, bekleyenMakbuz: false, hata: null, musteriId: null, dogrulanmaYuzdesi: 0, olusturmaAt: AN, guncellemeAt: AN,
});

describe('netleştirme kart bütçesi', () => {
  it('101+ üyeli ve 1 MiB üstü kart sözleşmeye ve bayt bütçesine sığar, kırpma işaretlenir', () => {
    const tam = kart(150);
    expect(Buffer.byteLength(JSON.stringify(tam))).toBeGreaterThan(1024 * 1024);
    const sigdi = kartiSigdir(tam);
    expect(sigdi.uyeler.length).toBeLessThanOrEqual(100);
    expect(sigdi.uyeKirpildi).toBe(true);
    expect(Buffer.byteLength(JSON.stringify({ gizli: false, kart: sigdi }))).toBeLessThanOrEqual(NETLESTIRME_KART_BAYT_BUTCESI + 64);
    expect(NetlestirmeKartSonucuSemasi.safeParse(kartliSonucuSigdir({ gizli: false, kart: tam })).success).toBe(true);
  });

  it('küçük kart aynen döner; kartsız sonuç dokunulmaz', () => {
    const k = kart(2);
    expect(kartiSigdir(k)).toBe(k);
    expect(kartliSonucuSigdir({ gizli: true, kart: null })).toEqual({ gizli: true, kart: null });
    expect(NetlestirmeKartiSemasi.safeParse(k).success).toBe(true);
  });
});
