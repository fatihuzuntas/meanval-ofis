import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  KancaKalkanSorParamsSemasi, KancaKalkanSorSonucuSemasi, KancaTerminalOlayParamsSemasi, KISISEL_METOTLAR, OfisYamlSemasi,
  ProjeYeniKararParamsSemasi, ProjeYeniKararSonucuSemasi, ProjeYeniOnerParamsSemasi, ProjeYeniOnerSonucuSemasi,
  SONUC_SOZLESMELERI, TERMINAL_HATA_KODLARI, TERMINAL_OTURUM_DESENI, TERMINAL_VERI_BAYT, TerminalIsVerParamsSemasi,
  TerminalIsVerSonucuSemasi, TerminalAboneParamsSemasi, TerminalAboneSonucuSemasi, TerminalBaslatParamsSemasi,
  TerminalBirakParamsSemasi, TerminalBirakSonucuSemasi, TerminalKabukBaslatParamsSemasi, TerminalKabukListeParamsSemasi,
  TerminalBoyutParamsSemasi, TerminalCercevesiSemasi, TerminalDisGecmisParamsSemasi,
  TerminalDisGecmisSonucuSemasi, TerminalEkleParamsSemasi, TerminalIzleParamsSemasi, TerminalKancaOlayiSemasi,
  TerminalKapatParamsSemasi, TerminalListeParamsSemasi, TerminalListeSonucuSemasi, TerminalOnayParamsSemasi,
  TerminalBaslatSonucuSemasi, TerminalOturumuSemasi, TerminalSurdurSonucuSemasi,
  TerminalSecimParamsSemasi, TerminalSecimSonucuSemasi, TerminalSurdurParamsSemasi, TerminalYazParamsSemasi,
  terminalSahneSunumu, type Metod, type SahneSunumAraclari,
} from '../src/index.js';

const termId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const proje = { tur: 'proje', projeId: 'ornek', ad: 'Örnek proje' };
const kisisel = { tur: 'kisisel', konu: 'Özel konu' };
const hesapId = 'claude-ana';
const hedefVeHesap = { hedef: proje, hesapId };
const soru = 'Durumu incele';
const secimSonucu = { ...hedefVeHesap, hesapAd: 'Claude', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' };
const oturum = {
  termId, sessionId, ...hedefVeHesap, durum: 'canli', baslangic: 123, sonEtkinlik: 456,
};
const kancaOlayi = { olay: 'PreToolUse', sessionId, kategori: 'dosya', hedef: 'notlar.txt' };
const kalkanIstegi = { sessionId, aracAdi: 'Bash', olgular: { kategori: 'kabuk', komut: 'pwd' } };
const disOturum = { sessionId, baslik: 'Önceki oturum', sonDegisim: 456, gitDali: 'main' };

describe('terminal RPC şemaları', () => {
  it.each([
    ['terminal.secim', TerminalSecimParamsSemasi, { soru, projeId: 'ornek', hesapId }, secimSonucu],
    ['terminal.baslat', TerminalBaslatParamsSemasi, { ...hedefVeHesap, soru }, { termId, sessionId }],
    ['terminal.isVer', TerminalIsVerParamsSemasi, { soru, projeId: 'ornek', ekler: ['resim_1'] }, { termId, sessionId, yeni: true, hedef: proje }],
    ['terminal.liste', TerminalListeParamsSemasi, {}, { oturumlar: [oturum] }],
    ['terminal.disGecmis', TerminalDisGecmisParamsSemasi, { ...hedefVeHesap, sinir: 100 }, { oturumlar: [disOturum] }],
    ['terminal.surdur', TerminalSurdurParamsSemasi, { sessionId, ...hedefVeHesap }, { termId }],
    ['terminal.surdur', TerminalSurdurParamsSemasi, { termId }, { termId }],
    ['terminal.abone', TerminalAboneParamsSemasi, { termId, sonSeq: 0 }, { ok: true, nesil: 1, eksikGecmis: true }],
    ['terminal.birak', TerminalBirakParamsSemasi, { termId }, { ok: true }],
    ['terminal.onay', TerminalOnayParamsSemasi, { termId, seq: 0 }, { ok: true }],
    ['terminal.yaz', TerminalYazParamsSemasi, { termId, veri: '\u0016' }, { ok: true }],
    ['terminal.boyut', TerminalBoyutParamsSemasi, { termId, cols: 80, rows: 24 }, { ok: true }],
    ['terminal.ekle', TerminalEkleParamsSemasi, { termId, ekId: 'resim_1' }, { ok: true }],
    ['terminal.kapat', TerminalKapatParamsSemasi, { termId }, { ok: true }],
    ['terminal.izle', TerminalIzleParamsSemasi, {}, { ok: true }],
    ['terminal.kabukBaslat', TerminalKabukBaslatParamsSemasi, { hedef: kisisel }, { termId }],
    ['terminal.kabukListe', TerminalKabukListeParamsSemasi, {}, { oturumlar: [{ termId, hedef: proje, baslangic: 123 }] }],
    ['kanca.terminalOlay', KancaTerminalOlayParamsSemasi, { olay: kancaOlayi }, { ok: true }],
    ['kanca.kalkanSor', KancaKalkanSorParamsSemasi, kalkanIstegi, { karar: 'sor', gerekce: 'Onay gerekiyor' }],
  ] as const)('%s geçerli alanları kabul eder ve fazla alanları reddeder', (metot, sema, params, sonuc) => {
    expect(sema.parse(params)).toEqual(params);
    expect(sema.safeParse({ ...params, fazla: true }).success).toBe(false);
    const sonucSemasi = metot === 'terminal.birak' ? TerminalBirakSonucuSemasi : SONUC_SOZLESMELERI[metot]?.sema;
    expect(sonucSemasi?.parse(sonuc)).toEqual(sonuc);
    expect(sonucSemasi?.safeParse({ ...sonuc, fazla: true }).success).toBe(false);
  });

  it('kişisel ve proje hedeflerini ayırır', () => {
    expect(TerminalSecimParamsSemasi.parse({ soru, kisiselKonu: 'Özel konu' })).toEqual({ soru, kisiselKonu: 'Özel konu' });
    const secim = { ...secimSonucu, hedef: kisisel, hassasiyet: 'ozel', guven: 'gm', gerekce: 'Konu eşleşti' };
    expect(TerminalSecimSonucuSemasi.parse(secim)).toEqual(secim);
    for (const hedef of [
      { ...proje, konu: kisisel.konu }, { ...kisisel, projeId: 'ornek' },
      { tur: 'proje', ad: 'Kimlik eksik' }, { ...kisisel, konu: 'x'.repeat(121) },
    ]) {
      expect(TerminalSecimSonucuSemasi.safeParse({ ...secim, hedef }).success).toBe(false);
    }
    expect(TerminalSecimSonucuSemasi.safeParse({ ...secim, saglayici: 'codex' }).success).toBe(false);
  });

  it('soru olmadan seçim ve başlatma kabul edilir (boş terminal)', () => {
    expect(TerminalSecimParamsSemasi.parse({ projeId: 'ornek' })).toEqual({ projeId: 'ornek' });
    expect(TerminalSecimParamsSemasi.parse({})).toEqual({});
    expect(TerminalBaslatParamsSemasi.parse(hedefVeHesap)).toEqual(hedefVeHesap);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...hedefVeHesap, soru: '' }).success).toBe(false);
  });

  it('kabuk başlatma yalnız hedef alır; yol, cwd ve hesap reddedilir', () => {
    for (const fazla of [{ cwd: '/tmp' }, { yol: '/tmp' }, { hesapId }, { soru }]) {
      expect(TerminalKabukBaslatParamsSemasi.safeParse({ hedef: proje, ...fazla }).success).toBe(false);
    }
    expect(TerminalKabukBaslatParamsSemasi.safeParse({ hedef: { ...kisisel, yol: '/tmp' } }).success).toBe(false);
    expect(TerminalKabukBaslatParamsSemasi.safeParse({}).success).toBe(false);
    const sonuc = SONUC_SOZLESMELERI['terminal.kabukBaslat'];
    expect(sonuc?.adIcermez).toBe(true);
    expect(sonuc?.modGecisindeRet).toBe(true);
  });

  it('başlatma sorusunu ve başlığını sınırlar', () => {
    const params = { ...hedefVeHesap, soru: 's'.repeat(20_000), baslik: 'b'.repeat(120) };
    expect(TerminalBaslatParamsSemasi.parse(params)).toEqual(params);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...params, soru: params.soru + 's' }).success).toBe(false);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...params, baslik: params.baslik + 'b' }).success).toBe(false);
  });

  it('UUID, imleç ve terminal boyutlarını doğrular', () => {
    expect(TerminalAboneParamsSemasi.parse({ termId })).toEqual({ termId });
    for (const seq of [-1, 0.5]) {
      expect(TerminalAboneParamsSemasi.safeParse({ termId, sonSeq: seq }).success).toBe(false);
      expect(TerminalOnayParamsSemasi.safeParse({ termId, seq }).success).toBe(false);
    }
    expect(TerminalKapatParamsSemasi.safeParse({ termId: 'terminal-1' }).success).toBe(false);
    expect(TerminalSurdurParamsSemasi.safeParse({ sessionId: 'oturum-1', ...hedefVeHesap }).success).toBe(false);
    expect(TerminalSurdurParamsSemasi.safeParse({ termId, sessionId, ...hedefVeHesap }).success).toBe(false);
    expect(TerminalBirakParamsSemasi.safeParse({ termId: 'terminal-1' }).success).toBe(false);
    expect(TerminalEkleParamsSemasi.safeParse({ termId, ekId: '../resim.png' }).success).toBe(false);
    for (const boyut of [{ cols: 2, rows: 2 }, { cols: 1000, rows: 500 }]) {
      expect(TerminalBoyutParamsSemasi.parse({ termId, ...boyut })).toEqual({ termId, ...boyut });
    }
    for (const boyut of [{ cols: 1, rows: 24 }, { cols: 1001, rows: 24 }, { cols: 80, rows: 501 }, { cols: 80, rows: 2.5 }]) {
      expect(TerminalBoyutParamsSemasi.safeParse({ termId, ...boyut }).success).toBe(false);
    }
  });

  it('terminale yazılan UTF-8 verinin bayt sınırını uygular', () => {
    for (const veri of ['a'.repeat(TERMINAL_VERI_BAYT), 'ğ'.repeat(TERMINAL_VERI_BAYT / 2)]) {
      expect(TerminalYazParamsSemasi.parse({ termId, veri })).toEqual({ termId, veri });
      expect(TerminalYazParamsSemasi.safeParse({ termId, veri: veri + 'a' }).success).toBe(false);
    }
  });

  it('yerel oturum satırında içerik, dış geçmişte ham özet kabul etmez', () => {
    for (const fazla of [{ prompt: soru }, { soru }, { veri: 'AAAA' }, { baslik: 'Başlık' }, { ozet: 'Özet' }]) {
      expect(TerminalListeSonucuSemasi.safeParse({ oturumlar: [{ ...oturum, ...fazla }] }).success).toBe(false);
    }
    expect(TerminalListeSonucuSemasi.safeParse({ oturumlar: [{ ...oturum, durum: 'guvenReddi' }] }).success).toBe(false);
    expect(TerminalDisGecmisSonucuSemasi.safeParse({ oturumlar: [{ ...disOturum, summary: 'Özet' }] }).success).toBe(false);
    for (const sinir of [0, 101, 1.5]) {
      expect(TerminalDisGecmisParamsSemasi.safeParse({ ...hedefVeHesap, sinir }).success).toBe(false);
    }
    expect(TerminalDisGecmisParamsSemasi.parse({ ...hedefVeHesap, sinir: 1 }).sinir).toBe(1);
    expect(TerminalDisGecmisSonucuSemasi.parse({ oturumlar: [{ ...disOturum, baslik: 'b'.repeat(200) }] }).oturumlar)
      .toHaveLength(1);
    expect(TerminalDisGecmisSonucuSemasi.safeParse({ oturumlar: [{ ...disOturum, baslik: 'b'.repeat(201) }] }).success)
      .toBe(false);
  });

  it('terminal listesi isteğe bağlı negatif olmayan tam canlı sayısını kabul eder', () => {
    const sonuc = { oturumlar: [] };
    expect(TerminalListeSonucuSemasi.parse(sonuc)).toEqual(sonuc);
    for (const canliSayisi of [0, 2]) {
      expect(TerminalListeSonucuSemasi.parse({ ...sonuc, canliSayisi })).toEqual({ ...sonuc, canliSayisi });
    }
    for (const canliSayisi of [-1, 1.5, '2', null]) {
      expect(TerminalListeSonucuSemasi.safeParse({ ...sonuc, canliSayisi }).success).toBe(false);
    }
  });

  it('abonelik sonucunda isteğe bağlı kapanış özetini doğrular', () => {
    const sonuc = { ok: false, nesil: 1, eksikGecmis: false };
    expect(TerminalAboneSonucuSemasi.parse(sonuc)).toEqual(sonuc);
    for (const kapanis of [{ durum: 'bitti', cikisKodu: 3 }, { durum: 'kesildi' }, { durum: 'guvenReddi' }]) {
      expect(TerminalAboneSonucuSemasi.parse({ ...sonuc, kapanis })).toEqual({ ...sonuc, kapanis });
    }
    expect(TerminalAboneSonucuSemasi.safeParse({ ...sonuc, kapanis: { durum: 'canli' } }).success).toBe(false);
  });

  it('canlı oturumun isteğe bağlı sahne özetinde en çok dört olay kabul eder', () => {
    const olaylar = [{ olay: 'UserPromptSubmit', sessionId }, kancaOlayi,
      { olay: 'PostToolUse', sessionId }, { olay: 'Stop', sessionId }];
    const sahneli = { ...oturum, sahne: { sessionId, olaylar } };
    const sonuc = { oturumlar: [sahneli, { ...oturum, durum: 'bitti' }] };
    expect(TerminalListeSonucuSemasi.parse(sonuc)).toEqual(sonuc);
    expect(TerminalListeSonucuSemasi.safeParse({
      oturumlar: [{ ...sahneli, sahne: { sessionId, olaylar: [...olaylar, kancaOlayi] } }],
    }).success).toBe(false);
  });
});

describe('terminal kancaları ve itme çerçeveleri', () => {
  it.each([
    'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure',
    'SubagentStart', 'SubagentStop', 'Notification', 'Stop', 'SessionEnd',
  ])('%s olayını indirgenmiş alanlarla kabul eder', olay => {
    expect(TerminalKancaOlayiSemasi.parse({ olay, sessionId })).toEqual({ olay, sessionId });
  });

  it('Stop olayında stopKancasiEtkin kabul, ham stop_hook_active red', () => {
    const olay = { olay: 'Stop', sessionId, stopKancasiEtkin: true };
    expect(TerminalKancaOlayiSemasi.parse(olay)).toEqual(olay);
    expect(TerminalKancaOlayiSemasi.safeParse({ ...olay, stopKancasiEtkin: 'evet' }).success).toBe(false);
    expect(TerminalKancaOlayiSemasi.safeParse({ olay: 'Stop', sessionId, stop_hook_active: true }).success).toBe(false);
  });

  it('kanca olayında ham alanları ve uzun metinleri reddeder', () => {
    for (const fazla of [
      { prompt: soru }, { tool_input: { command: 'pwd' } }, { tool_response: 'çıktı' },
      { cikti: 'çıktı' }, { kategori: 'ham' }, { hedef: 'h'.repeat(121) },
      { aracAdi: 'a'.repeat(81) }, { ajanId: 'a'.repeat(81) },
    ]) {
      expect(KancaTerminalOlayParamsSemasi.safeParse({ olay: { ...kancaOlayi, ...fazla } }).success).toBe(false);
    }
  });

  it('kalkan olgularında komut ve yol sınırlarını uygular', () => {
    const olgular = {
      ...kalkanIstegi.olgular, yollar: Array.from({ length: 20 }, (_, i) => 'dosya-' + i), komut: 'x'.repeat(64_000),
      mcpSunucu: 'ornek', url: 'https://example.test', cwd: '/'.padEnd(4096, 'd'),
    };
    expect(KancaKalkanSorParamsSemasi.parse({ ...kalkanIstegi, olgular }).olgular).toEqual(olgular);
    for (const fazla of [
      { yollar: [...olgular.yollar, '21'] }, { komut: olgular.komut + 'x' }, { tool_input: {} },
      { cwd: 'c'.repeat(4097) }, { yollar: ['y'.repeat(4097)] }, { url: 'u'.repeat(4097) }, { mcpSunucu: 'm'.repeat(201) },
    ]) {
      expect(KancaKalkanSorParamsSemasi.safeParse({ ...kalkanIstegi, olgular: { ...olgular, ...fazla } }).success).toBe(false);
    }
  });

  it('veri çerçevesinde başlık, imleç, revizyon, base64 ve boyutu doğrular', () => {
    const veri = Buffer.alloc(TERMINAL_VERI_BAYT / 4 * 3).toString('base64');
    const cerceve = { tur: 'terminal.veri', termId, nesil: 1, seq: 0, modRev: 4, veri };
    expect(veri).toHaveLength(TERMINAL_VERI_BAYT);
    expect(TerminalCercevesiSemasi.parse(cerceve)).toEqual(cerceve);
    for (const fazla of [
      { veri: '!' }, { veri: veri + 'AAAA' }, { seq: -1 }, { seq: 1.5 },
      { modRev: -1 }, { modRev: 1.5 }, { nesil: -1 }, { nesil: 1.5 }, { nesil: undefined }, { termId: 'gecersiz' }, { prompt: soru },
    ]) {
      expect(TerminalCercevesiSemasi.safeParse({ ...cerceve, ...fazla }).success).toBe(false);
    }
  });

  it('güven reddini durum çerçevesinde taşır', () => {
    const cerceve = { tur: 'terminal.durum', termId, nesil: 1, durum: 'guvenReddi', cikisKodu: 1 };
    expect(TerminalCercevesiSemasi.parse(cerceve)).toEqual(cerceve);
    expect(TerminalCercevesiSemasi.safeParse({ ...cerceve, cikisKodu: 1.5 }).success).toBe(false);
    for (const nesil of [-1, 1.5, undefined]) {
      expect(TerminalCercevesiSemasi.safeParse({ ...cerceve, nesil }).success).toBe(false);
      expect(TerminalAboneSonucuSemasi.safeParse({ ok: true, eksikGecmis: false, nesil }).success).toBe(false);
    }
  });

  it('özel sahne olayında hedefi çıkarır', () => {
    const cerceve = { tur: 'terminal.sahne', termId, olay: kancaOlayi, modRev: 4 };
    expect(terminalSahneSunumu(cerceve, 'is')).toEqual(cerceve);
    expect(terminalSahneSunumu(cerceve, 'ozel')).toEqual({
      ...cerceve, olay: { olay: 'PreToolUse', sessionId, kategori: 'dosya' },
    });
    expect(cerceve.olay.hedef).toBe('notlar.txt');
  });
});

describe('terminal gizliliği ve YAML', () => {
  const araclar: SahneSunumAraclari = { tamTakma: () => undefined, opak: () => 'Takma ad' };

  it('kayıt sunumunda oturum etiketlerini ve kalkan gerekçesini gizler', () => {
    const kisiselMetotlar: Metod[] = ['terminal.secim', 'terminal.liste', 'terminal.disGecmis', 'terminal.kabukListe'];
    for (const metot of kisiselMetotlar) {
      expect(KISISEL_METOTLAR.has(metot)).toBe(true);
      expect(SONUC_SOZLESMELERI[metot]?.adIcermez).toBe(false);
    }
    expect(SONUC_SOZLESMELERI['terminal.liste']?.sunum?.({ oturumlar: [{ ...oturum, hedef: kisisel }], canliSayisi: 1 }, araclar))
      .toEqual({ oturumlar: [] });
    expect(SONUC_SOZLESMELERI['terminal.kabukListe']?.sunum?.({ oturumlar: [{ termId, hedef: kisisel, baslangic: 1 }] }, araclar))
      .toEqual({ oturumlar: [] });
    expect(() => SONUC_SOZLESMELERI['terminal.secim']?.sunum?.(secimSonucu, araclar)).toThrow();
    const disGecmis = SONUC_SOZLESMELERI['terminal.disGecmis'];
    expect(disGecmis?.modGecisindeRet).toBe(true);
    expect(() => disGecmis?.sunum?.({ oturumlar: [disOturum] }, araclar)).toThrow();
    expect(SONUC_SOZLESMELERI['kanca.kalkanSor']?.sunum?.({ karar: 'reddet', gerekce: 'Özel dosya' }, araclar))
      .toEqual({ karar: 'reddet' });
    // Serbest karar sunumda komutu taşımaz.
    expect(SONUC_SOZLESMELERI['kanca.kalkanSor']?.sunum?.({ karar: 'serbest', komut: "/usr/bin/sips 'x'" }, araclar))
      .toEqual({ karar: 'serbest' });
  });

  it('kalkan sonucu serbest karar ve komut üst sınırını doğrular', () => {
    const sema = KancaKalkanSorSonucuSemasi;
    expect(sema.parse({ karar: 'serbest', komut: '/usr/bin/sips x' })).toEqual({ karar: 'serbest', komut: '/usr/bin/sips x' });
    expect(sema.parse({ karar: 'serbest' })).toEqual({ karar: 'serbest' });
    expect(sema.safeParse({ karar: 'serbest', komut: 'a'.repeat(4000) }).success).toBe(true);
    expect(sema.safeParse({ karar: 'serbest', komut: 'a'.repeat(4001) }).success).toBe(false);
    expect(sema.safeParse({ karar: 'bilinmeyen' }).success).toBe(false);
  });

  it('eski v4 YAML geçerlidir ve kişisel kök verilirse olduğu gibi okunur', () => {
    const eski = {
      surum: 4, ofis: { ad: 'Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    };
    expect(OfisYamlSemasi.parse(eski)).toEqual(eski);
    const yeni = { ...eski, ofis: { ...eski.ofis, kisiselKoku: '~/Belgeler/Kişisel' } };
    expect(OfisYamlSemasi.parse(yeni)).toEqual(yeni);
    expect(OfisYamlSemasi.safeParse({ ...eski, ofis: { ...eski.ofis, kisiselKoku: 123 } }).success).toBe(false);
    expect(OfisYamlSemasi.safeParse({ ...yeni, ofis: { ...yeni.ofis, fazla: true } }).success).toBe(false);
  });
});

describe('terminal uzaktan (Remote Control) alanı', () => {
  it('BaslatSonucu, SurdurSonucu ve Oturum uzaktan ile ve onsuz geçer', () => {
    for (const uzaktan of [undefined, true, false]) {
      const ek = uzaktan === undefined ? {} : { uzaktan };
      expect(TerminalBaslatSonucuSemasi.safeParse({ termId, sessionId, ...ek }).success).toBe(true);
      expect(TerminalSurdurSonucuSemasi.safeParse({ termId, ...ek }).success).toBe(true);
      expect(TerminalOturumuSemasi.safeParse({ ...oturum, ...ek }).success).toBe(true);
    }
    expect(TerminalBaslatSonucuSemasi.safeParse({ termId, sessionId, uzaktan: 'evet' }).success).toBe(false);
    expect(TerminalSurdurSonucuSemasi.safeParse({ termId, uzaktan: 1 }).success).toBe(false);
    expect(TerminalSurdurSonucuSemasi.safeParse({ termId, fazla: true }).success).toBe(false);
  });

  it('abone ve birak parametreleri uzaktan kabul etmez', () => {
    expect(TerminalAboneParamsSemasi.safeParse({ termId, uzaktan: true }).success).toBe(false);
    expect(TerminalBirakParamsSemasi.safeParse({ termId, uzaktan: true }).success).toBe(false);
    expect(TerminalSurdurParamsSemasi.safeParse({ termId, uzaktan: true }).success).toBe(false);
  });
});

describe('terminal.isVer ve ek alanlar', () => {
  it('başlatma ekleri 1-6 aralığında kabul edilir', () => {
    const ekler = Array.from({ length: 6 }, (_, i) => `resim_${i}`);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...hedefVeHesap, soru, ekler }).success).toBe(true);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...hedefVeHesap, soru, ekler: [] }).success).toBe(false);
    expect(TerminalBaslatParamsSemasi.safeParse({ ...hedefVeHesap, soru, ekler: [...ekler, 'resim_9'] }).success).toBe(false);
  });

  it('isVer yalnız soru ile geçerli; sonuçta yeni zorunlu; kişisel konu ve hesap kabul', () => {
    expect(TerminalIsVerParamsSemasi.safeParse({ soru }).success).toBe(true);
    expect(TerminalIsVerParamsSemasi.safeParse({ soru, kisiselKonu: 'Sağlık', hesapId }).success).toBe(true);
    expect(TerminalIsVerParamsSemasi.safeParse({ projeId: 'ornek' }).success).toBe(false);
    expect(TerminalIsVerSonucuSemasi.safeParse({ termId, sessionId, hedef: proje }).success).toBe(false);
  });

  it('isVer kişisel metot değildir, adı içerir ve onay_bekliyor kodu tanımlıdır', () => {
    expect(KISISEL_METOTLAR.has('terminal.isVer' as Metod)).toBe(false);
    expect(SONUC_SOZLESMELERI['terminal.isVer']?.adIcermez).toBe(true);
    expect(TERMINAL_HATA_KODLARI.onayBekliyor).toBe('onay_bekliyor');
  });

  it('oturum adresi deseni yalnız claude.ai oturumlarını kabul eder', () => {
    expect(TERMINAL_OTURUM_DESENI.test('https://claude.ai/code/session_AbCd1234Ef')).toBe(true);
    for (const kotu of ['https://claude.ai/code/session_kisa', 'http://claude.ai/code/session_AbCd1234Ef', 'https://claude.ai/code/session_AbCd1234Ef/x']) {
      expect(TERMINAL_OTURUM_DESENI.test(kotu)).toBe(false);
    }
  });
});

describe('yeni proje hedefi ve onay RPC şemaları', () => {
  const hash = 'abcdefghijklmnop123456';
  const yeniHedef = {
    tur: 'yeni_proje' as const, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
    klasorYolu: '/Users/ornek/Documents/Projelerim/pazar-taramasi', klasorVar: false, klasorBosDegil: false,
  };

  it('terminal.secim yeni_proje hedefini kabul eder, terminal.baslat reddeder', () => {
    expect(TerminalSecimSonucuSemasi.parse({ ...secimSonucu, hedef: yeniHedef, guven: 'gm' }).hedef).toEqual(yeniHedef);
    expect(TerminalBaslatParamsSemasi.safeParse({ hedef: yeniHedef, hesapId, soru }).success).toBe(false);
    for (const kotuId of ['', '-bas', '.gizli', 'a..b', 'a/b', '../x', 'boşluk var', 'şirket', 'a'.repeat(65)]) {
      expect(TerminalSecimSonucuSemasi.safeParse({ ...secimSonucu, hedef: { ...yeniHedef, id: kotuId } }).success).toBe(false);
    }
  });

  it('proje.yeniOner ve proje.yeniKarar parametre ve sonuçlarını doğrular', () => {
    const onerP = { id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval', soru, hesapId, ekler: ['resim_1'] };
    expect(ProjeYeniOnerParamsSemasi.parse(onerP)).toEqual(onerP);
    expect(ProjeYeniOnerParamsSemasi.safeParse({ ...onerP, id: '../kacis' }).success).toBe(false);
    expect(ProjeYeniOnerParamsSemasi.safeParse({ ...onerP, ad: '   ' }).success).toBe(false);
    expect(ProjeYeniOnerParamsSemasi.safeParse({ ...onerP, fazla: true }).success).toBe(false);

    const onerS = {
      onayId: termId, hash, id: 'pazar-taramasi', ad: 'Pazar Taraması', kurum: 'meanval',
      klasorYolu: yeniHedef.klasorYolu, klasorVar: true, klasorBosDegil: true, ofisYamlFarki: '+ projeler:\n+   pazar-taramasi:',
    };
    expect(ProjeYeniOnerSonucuSemasi.parse(onerS)).toEqual(onerS);
    expect(ProjeYeniOnerSonucuSemasi.safeParse({ ...onerS, fazla: 1 }).success).toBe(false);

    expect(ProjeYeniKararParamsSemasi.parse({ onayId: termId, karar: 'onayla', hash })).toEqual({ onayId: termId, karar: 'onayla', hash });
    expect(ProjeYeniKararParamsSemasi.safeParse({ onayId: termId, karar: 'onayla' }).success).toBe(false);
    expect(ProjeYeniKararParamsSemasi.parse({ onayId: termId, karar: 'reddet', kisiselKonuAc: true }))
      .toEqual({ onayId: termId, karar: 'reddet', kisiselKonuAc: true });

    const terminal = { termId, sessionId, yeni: true, hedef: proje };
    expect(ProjeYeniKararSonucuSemasi.parse({ durum: 'onaylandi', onayId: termId, projeId: 'pazar-taramasi', klasorYolu: yeniHedef.klasorYolu, terminal }))
      .toMatchObject({ durum: 'onaylandi', projeId: 'pazar-taramasi' });
    expect(ProjeYeniKararSonucuSemasi.parse({ durum: 'reddedildi', onayId: termId })).toEqual({ durum: 'reddedildi', onayId: termId });
    expect(() => SONUC_SOZLESMELERI['proje.yeniOner']?.sunum?.(onerS, { tamTakma: () => undefined, opak: () => 'x' })).toThrow();
    // Kayıt modunda yalnız terminalsiz ret geçer; onay ya da terminalli ret reddedilir.
    const sunum = SONUC_SOZLESMELERI['proje.yeniKarar']?.sunum;
    const takma = { tamTakma: () => undefined, opak: () => 'x' };
    expect(sunum?.({ durum: 'reddedildi', onayId: termId }, takma)).toEqual({ durum: 'reddedildi', onayId: termId });
    expect(() => sunum?.({ durum: 'reddedildi', onayId: termId, terminal }, takma)).toThrow();
    expect(() => sunum?.({ durum: 'onaylandi', onayId: termId, projeId: 'pazar-taramasi', klasorYolu: yeniHedef.klasorYolu }, takma)).toThrow();

    // Terminal açılamadıysa proje yine onaylandı: terminal isteğe bağlı, neden ve kod taşınır.
    expect(ProjeYeniKararSonucuSemasi.parse({
      durum: 'onaylandi', onayId: termId, projeId: 'pazar-taramasi', klasorYolu: yeniHedef.klasorYolu,
      terminalHatasi: 'Terminal açılamadı', terminalHataKodu: 'pty_yok',
    })).toMatchObject({ terminalHataKodu: 'pty_yok' });
    expect(ProjeYeniKararParamsSemasi.parse({ onayId: termId, karar: 'onayla', hash, kaynakOnayi: true })).toMatchObject({ kaynakOnayi: true });
  });
});
