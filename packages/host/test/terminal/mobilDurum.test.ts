// Terminalin telefon durumu: onay beklemesi geçişleri, yalnız geçişte bildirim, kapanış ve DB'deki biten
// oturumların eşik/sınırla birleşmesi. İçerik (konu adı, prompt) çıktıya girmez.
import { randomUUID } from 'node:crypto';
import type { TerminalHedef, TerminalKancaOlayi } from '@ofis/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import {
  CIKTI_ESIK_BAYT, ciktiKanitiSarmala, onayiCozenGirdi, TerminalMobilDurumu, type TerminalMobilDegisimi,
} from '../../src/terminal/mobilDurum.js';
import type { PtySureci } from '../../src/terminal/pty.js';

const SID = '22222222-2222-4222-8222-222222222222';
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '33333333-3333-4333-8333-333333333333';
const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'Kukla Proje' };
const kisisel: TerminalHedef = { tur: 'kisisel', konu: 'Banka-Dokumu' };
const olay = (ad: TerminalKancaOlayi['olay']): TerminalKancaOlayi => ({ olay: ad, sessionId: SID });

let db: Db;
let depo: TerminalDepo;
let simdi: number;
let durum: TerminalMobilDurumu;
let degisimler: TerminalMobilDegisimi[];

beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
  depo = new TerminalDepo(db);
  simdi = 1_000_000;
  durum = new TerminalMobilDurumu({ depo, saat: () => simdi, acilistaKesilen: 2 });
  degisimler = [];
  durum.dinle((d) => { degisimler.push(d); });
});

const ac = (termId = T1, hedef: TerminalHedef = proje, uzaktan = true): void => {
  durum.acildi({ termId, hedef, hassasiyet: 'is', uzaktan, baslangic: simdi });
};
const durumu = (termId = T1): string | undefined => durum.oturumlar(0, 10).find((o) => o.termId === termId)?.durum;

describe('canlı geçişler', () => {
  it('açılış calisiyor bildirir; etiket proje adı, oturumlar çıktısında yok', () => {
    ac();
    expect(degisimler).toHaveLength(1);
    expect(degisimler[0]).toMatchObject({ tur: 'durum', etiket: 'Kukla Proje', oturum: { termId: T1, durum: 'calisiyor', uzaktan: true, projeId: 'kukla' } });
    expect(JSON.stringify(durum.oturumlar(0, 10))).not.toContain('Kukla Proje');
    expect(durum.acilistaKesilen).toBe(2);
  });

  it('PermissionRequest → onayBekliyor; aynı onayda ikinci istek bölümü artırmaz', () => {
    ac();
    simdi += 10;
    durum.olay(T1, olay('PermissionRequest'));
    durum.olay(T1, olay('PermissionRequest'));
    expect(durumu()).toBe('onayBekliyor');
    expect(degisimler).toHaveLength(2);
    const d = degisimler[1];
    expect(d?.tur === 'durum' && d.oturum.guncellendi).toBe(simdi);
    const ilkBolum = d?.tur === 'durum' ? d.onayBolumu : -1;
    durum.olay(T1, olay('PostToolUse'));
    durum.olay(T1, olay('PermissionRequest'));
    const son = degisimler.at(-1);
    expect(son?.tur === 'durum' && son.onayBolumu).toBeGreaterThan(ilkBolum);
  });

  it.each(['PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'SessionEnd'] as const)('%s onayı çözer', (ad) => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    durum.olay(T1, olay(ad));
    expect(durumu()).toBe('calisiyor');
    expect(degisimler.map((d) => (d.tur === 'durum' ? d.oturum.durum : d.tur))).toEqual(['calisiyor', 'onayBekliyor', 'calisiyor']);
  });

  it('Stop onayı tek bildirimle çözer ve yanıt beklemesine geçirir', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    durum.olay(T1, olay('Stop'));
    expect(durumu()).toBe('yanitBekliyor');
    expect(degisimler.map((d) => (d.tur === 'durum' ? d.oturum.durum : d.tur))).toEqual(['calisiyor', 'onayBekliyor', 'yanitBekliyor']);
  });

  it('Enter girdisi onayı çözer; onay yokken Enter ve PostToolUse bildirim üretmez', () => {
    ac();
    durum.girdi(T1, '\r');
    durum.olay(T1, olay('PostToolUse'));
    expect(degisimler).toHaveLength(1);
    durum.olay(T1, olay('PermissionRequest'));
    durum.girdi(T1, '\r');
    expect(durumu()).toBe('calisiyor');
    expect(degisimler).toHaveLength(3);
  });

  it('ok tuşu, xterm odak raporu ve DA yanıtı onayı çözmez; Esc, rakam ve Ctrl+C çözer', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    for (const veri of ['\x1b[B', '\x1b[A', '\x1bOB', '\x1b[O', '\x1b[I', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b]11;rgb:0000/0000/0000\x07']) {
      durum.girdi(T1, veri);
      expect(durumu()).toBe('onayBekliyor');
    }
    expect(degisimler).toHaveLength(2);
    durum.girdi(T1, '\x1b');
    expect(durumu()).toBe('yanitBekliyor');
    expect(['1', '\x03', '\x1b[B\r', '\x1b\r'].every(onayiCozenGirdi)).toBe(true);
    // Bracketed paste içindeki satır sonu Enter sayılmaz; harf ve çok haneli metin de.
    expect(['\x1b[200~a\rb\x1b[201~', 'y', '12', '', '\x1b[O\x1b[I'].some(onayiCozenGirdi)).toBe(false);
  });

  it('eski oturumun geç SessionEnd’i (/clear sonrası) yeni oturumun onayını çözmez; güncel SessionEnd çözer', () => {
    const YENI = '44444444-4444-4444-8444-444444444444';
    ac();
    durum.olay(T1, olay('SessionStart'));
    durum.olay(T1, { olay: 'SessionStart', sessionId: YENI });
    durum.olay(T1, { olay: 'PermissionRequest', sessionId: YENI });
    durum.olay(T1, olay('SessionEnd'));
    expect(durumu()).toBe('onayBekliyor');
    durum.olay(T1, { olay: 'SessionEnd', sessionId: YENI });
    expect(durumu()).toBe('calisiyor');
  });

  it('Notification ve diğer olaylar durumu değiştirmez', () => {
    ac();
    // Gerçek sıra: SessionStart açılışta gelir; ardından tur başlatan olay terminali çalışıyor yapar.
    for (const ad of ['SessionStart', 'Notification', 'PreToolUse', 'SubagentStart'] as const) durum.olay(T1, olay(ad));
    expect(durumu()).toBe('calisiyor');
    durum.olay(T1, olay('PermissionRequest'));
    durum.olay(T1, olay('Notification'));
    expect(durumu()).toBe('onayBekliyor');
    expect(degisimler).toHaveLength(2);
  });

  it('istemsiz açılan (boş) terminal SessionStart sonrası tur görmeden yanıt bekliyor görünür', () => {
    ac();
    durum.olay(T1, olay('SessionStart'));
    expect(durumu()).toBe('yanitBekliyor');
    durum.olay(T1, olay('UserPromptSubmit'));
    expect(durumu()).toBe('calisiyor');
  });

  it('bilinmeyen termId yok sayılır', () => {
    durum.olay(T2, olay('PermissionRequest'));
    durum.girdi(T2, '\r');
    durum.kapandi(T2, 'bitti', false);
    expect(degisimler).toEqual([]);
    expect(durum.oturumlar(0, 10)).toEqual([]);
  });

  it('kapandi canlıdan siler ve bildirir; dinleyici hatası diğerlerini durdurmaz', () => {
    durum.dinle(() => { throw new Error('bozuk'); });
    ac();
    durum.kapandi(T1, 'guvenReddi', false);
    expect(degisimler.at(-1)).toEqual({
      tur: 'kapandi', termId: T1, durum: 'guvenReddi', kullanici: false, hassasiyet: 'is', etiket: 'Kukla Proje', baslangic: simdi,
    });
    expect(durum.oturumlar(0, 10)).toEqual([]);
  });

  it('dinle bırakılınca bildirim gitmez', () => {
    const birak = durum.dinle(() => { throw new Error('çağrılmamalı'); });
    birak();
    const sayac: TerminalMobilDegisimi[] = [];
    durum.dinle((d) => { sayac.push(d); });
    ac();
    expect(sayac).toHaveLength(1);
  });

  it('kişisel canlı satırda projeId yok; konu yalnız push etiketinde', () => {
    ac(T1, kisisel);
    expect(degisimler[0]).toHaveProperty('etiket', 'Banka-Dokumu');
    const [o] = durum.oturumlar(0, 10);
    expect(o).toMatchObject({ hedefTur: 'kisisel', durum: 'calisiyor' });
    expect(o).not.toHaveProperty('projeId');
    expect(JSON.stringify(o)).not.toContain('Banka');
  });
});

describe('çıktı kanıtı (A0: onay anında kanca yok)', () => {
  /** `ms` boyunca her `adim` ms'de `bayt` çıktı (A0 ölçüm biçimi). */
  const ak = (ms: number, bayt: number, adim = 100, termId = T1): void => {
    for (let t = 0; t < ms; t += adim) { simdi += adim; durum.cikti(termId, bayt); }
  };
  /** Diyalog beklerken yanıp sönen ⏺: ~0,6 sn'de bir 40 B. */
  const yanipSon = (ms: number): void => { ak(ms, 40, 600); };
  /** Onaydan sonra araç koşarken: saniyede ~400 B. */
  const kosar = (ms: number, termId = T1): void => { ak(ms, 40, 100, termId); };

  it('diyalog beklerken yanıp sönme çözmez; onay sonrası sürekli çıktı ≤ 5 sn içinde calisiyor', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    yanipSon(76_000);
    expect(durumu()).toBe('onayBekliyor');
    const onayAni = simdi;
    while (durumu() === 'onayBekliyor' && simdi - onayAni < 10_000) kosar(100);
    expect(durumu()).toBe('calisiyor');
    expect(simdi - onayAni).toBeLessThanOrEqual(5_000);
    expect(degisimler.map((d) => (d.tur === 'durum' ? d.oturum.durum : d.tur))).toEqual(['calisiyor', 'onayBekliyor', 'calisiyor']);
  });

  it('ret (Esc/No sonrası 0 B/sn, olay yok) onayı çözmez: bilinen sınır', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    simdi += 120_000;
    durum.cikti(T1, 0);
    expect(durumu()).toBe('onayBekliyor');
  });

  it('eşik üstü saniyeler bitişik değilse çözmez', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    for (let i = 0; i < 6; i++) {
      simdi = (Math.floor(simdi / 1000) + 2) * 1000;
      durum.cikti(T1, CIKTI_ESIK_BAYT * 3);
    }
    expect(durumu()).toBe('onayBekliyor');
  });

  it('takvim saniyesi sınırı ~1 sn çıktıyı "3 saniye" saymaz (999/1000/2000 ms ve 1980/2500/3010 ms)', () => {
    ac();
    const pr = simdi;
    durum.olay(T1, olay('PermissionRequest'));
    for (const t of [999, 1000, 2000]) { simdi = pr + t; durum.cikti(T1, 400); }
    expect(durumu()).toBe('onayBekliyor');
    durum.olay(T1, olay('PostToolUse'));
    simdi = 1_001_950;
    durum.olay(T1, olay('PermissionRequest'));
    for (const t of [1_001_980, 1_002_500, 1_003_010]) { simdi = t; durum.cikti(T1, 400); }
    expect(durumu()).toBe('onayBekliyor');
  });

  it('en erken PR + 1 sn susturma + 3 tamamlanmış pencere sonra çözer; eksik son pencere çözmez', () => {
    ac();
    const pr = simdi;
    durum.olay(T1, olay('PermissionRequest'));
    kosar(3_900);
    expect(durumu()).toBe('onayBekliyor');
    kosar(100);
    expect(durumu()).toBe('calisiyor');
    const son = degisimler.at(-1);
    expect(son?.tur === 'durum' && son.oturum.guncellendi - pr).toBe(4_000);
    durum.olay(T1, olay('PermissionRequest'));
    kosar(3_000);
    ak(1_000, 15);
    ak(500, 400);
    expect(durumu()).toBe('onayBekliyor');
  });

  it('onaydayken gelen ikinci PermissionRequest kanıtı sıfırlar, yeni bölüm açmaz', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    kosar(3_500);
    const sayi = degisimler.length;
    durum.olay(T1, olay('PermissionRequest'));
    expect(degisimler).toHaveLength(sayi);
    kosar(3_500);
    expect(durumu()).toBe('onayBekliyor');
    kosar(1_000);
    expect(durumu()).toBe('calisiyor');
  });

  it('Remote Control bağlıyken ölçülen bekleme (40–82 B/sn) ve A0 tepesi 110 B/sn çözmez', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    for (let i = 0; i < 20; i++) { ak(1_000, 41, 500); ak(1_000, 42, 1_000); }
    ak(60_000, 22, 200);
    expect(durumu()).toBe('onayBekliyor');
  });

  it('önceki bölümün çıktısı yeni bölümü çözmez (A0-6: paralel araçlar sırayla sorulur)', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    kosar(2_000);
    expect(durumu()).toBe('onayBekliyor');
    durum.olay(T1, olay('PostToolUse'));
    durum.olay(T1, olay('PermissionRequest'));
    ak(300, 100);
    yanipSon(30_000);
    expect(durumu()).toBe('onayBekliyor');
  });

  it('başka terminalin çıktısı ve sonucu bu onayı çözmez', () => {
    ac(T1);
    ac(T2);
    durum.olay(T1, olay('PermissionRequest'));
    kosar(10_000, T2);
    durum.olay(T2, olay('PostToolUse'));
    expect(durumu(T1)).toBe('onayBekliyor');
    expect(durumu(T2)).toBe('calisiyor');
  });

  it('boyut değişimi ve ok tuşu yeniden çizimi kanıt sayılmaz; sustukça sonrası yine sayılır', () => {
    ac();
    durum.olay(T1, olay('PermissionRequest'));
    for (let i = 0; i < 8; i++) {
      durum.boyut(T1);
      durum.cikti(T1, 3_000);
      simdi += 400;
      durum.girdi(T1, '\x1b[B');
      durum.cikti(T1, 2_000);
      simdi += 400;
    }
    expect(durumu()).toBe('onayBekliyor');
    simdi += 1_000;
    kosar(5_000);
    expect(durumu()).toBe('calisiyor');
  });

  it('onay yokken çıktı ve boyut bildirim üretmez; bilinmeyen termId yok sayılır', () => {
    ac();
    kosar(5_000);
    durum.boyut(T1);
    durum.cikti(T2, 10_000);
    durum.boyut(T2);
    expect(degisimler).toHaveLength(1);
  });

  it('ciktiKanitiSarmala: bayt sayısı UTF-8, boyut önce bildirilir, hedef hatası akışı bozmaz', () => {
    const cagri: string[] = [];
    let veriFn: ((v: string | Uint8Array) => void) | undefined;
    const ham: PtySureci = {
      pid: 42,
      onData: (f) => { veriFn = f; },
      onExit: () => undefined,
      pause: () => { cagri.push('pause'); },
      resume: () => { cagri.push('resume'); },
      write: (v) => { cagri.push(`write:${v}`); },
      resize: (c, r) => { cagri.push(`resize:${c}x${r}`); },
      kill: (sinyal) => { cagri.push(`kill:${sinyal ?? ''}`); },
    };
    const sayilan: number[] = [];
    const sarili = ciktiKanitiSarmala(ham, T1, {
      cikti: (termId, bayt) => { expect(termId).toBe(T1); sayilan.push(bayt); if (bayt === 1) throw new Error('bozuk'); },
      boyut: () => { cagri.push('boyut'); throw new Error('bozuk'); },
    });
    const gelen: (string | Uint8Array)[] = [];
    sarili.onData((v) => { gelen.push(v); });
    veriFn?.('⏺a');
    veriFn?.(new Uint8Array(5));
    veriFn?.('x');
    expect(sayilan).toEqual([4, 5, 1]);
    expect(gelen).toHaveLength(3);
    sarili.resize(80, 24);
    sarili.write('y');
    sarili.pause();
    sarili.resume();
    sarili.kill('SIGTERM');
    expect(sarili.pid).toBe(42);
    expect(cagri).toEqual(['boyut', 'resize:80x24', 'write:y', 'pause', 'resume', 'kill:SIGTERM']);
  });
});

describe('DB birleşimi', () => {
  const ekle = (termId: string, o: { durum: 'canli' | 'bitti' | 'kesildi'; bitis: number | null; sonEtkinlik: number; hedefTur?: 'proje' | 'kisisel'; hedefId?: string }) =>
    depo.ekle({
      termId, sessionId: randomUUID(), hedefTur: o.hedefTur ?? 'proje', hedefId: o.hedefId ?? 'kukla', hesapId: 'claude-ana',
      hassasiyet: 'is', durum: o.durum, baslangic: 10, sonEtkinlik: o.sonEtkinlik, bitis: o.bitis,
    });

  it('bitti/kesildi satırlar eşikten sonra gelir; canlı DB satırı bellekte yoksa gelmez; sıralama ve sınır', () => {
    ekle('a0000000-0000-4000-8000-000000000001', { durum: 'bitti', bitis: 500, sonEtkinlik: 400 });
    ekle('a0000000-0000-4000-8000-000000000002', { durum: 'kesildi', bitis: null, sonEtkinlik: 700 });
    ekle('a0000000-0000-4000-8000-000000000003', { durum: 'bitti', bitis: 100, sonEtkinlik: 90 });
    ekle('a0000000-0000-4000-8000-000000000004', { durum: 'canli', bitis: null, sonEtkinlik: 900 });
    ekle('a0000000-0000-4000-8000-000000000005', { durum: 'bitti', bitis: 600, sonEtkinlik: 600, hedefTur: 'kisisel', hedefId: 'k_0123456789abcdef' });
    const liste = durum.oturumlar(200, 10);
    expect(liste.map((o) => [o.termId.slice(-1), o.durum, o.guncellendi])).toEqual([
      ['2', 'kesildi', 700], ['5', 'bitti', 600], ['1', 'bitti', 500],
    ]);
    expect(liste.every((o) => !o.uzaktan && o.baslangic === 10)).toBe(true);
    expect(liste.find((o) => o.termId.endsWith('5'))).not.toHaveProperty('projeId');
    expect(JSON.stringify(liste)).not.toContain('k_0123');
    expect(liste.find((o) => o.termId.endsWith('1'))?.projeId).toBe('kukla');
    expect(durum.oturumlar(200, 2)).toHaveLength(2);
  });

  it('canlı tablo DB satırını ezer', () => {
    ekle(T1, { durum: 'bitti', bitis: simdi - 5, sonEtkinlik: simdi - 5 });
    ac(T1);
    durum.olay(T1, olay('PermissionRequest'));
    expect(durum.oturumlar(0, 10)).toEqual([expect.objectContaining({ termId: T1, durum: 'onayBekliyor', uzaktan: true })]);
  });
});
