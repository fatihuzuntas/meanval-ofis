// Terminalin telefon durumu: yanıt beklemesi (yanitBekliyor), iş girişi için yazılabilirlik ve RC adresi.
import type { TerminalHedef, TerminalKancaOlayi } from '@ofis/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { dbAc } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { ciktiKanitiSarmala, TerminalMobilDurumu, type TerminalMobilDegisimi } from '../../src/terminal/mobilDurum.js';
import type { PtySureci } from '../../src/terminal/pty.js';

const SID = '22222222-2222-4222-8222-222222222222';
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '33333333-3333-4333-8333-333333333333';
const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'Kukla Proje' };
const olay = (ad: TerminalKancaOlayi['olay']): TerminalKancaOlayi => ({ olay: ad, sessionId: SID });

let durum: TerminalMobilDurumu;
let degisimler: TerminalMobilDegisimi[];

beforeEach(() => {
  const db = dbAc(':memory:');
  migrationUygula(db);
  durum = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => 1_000_000, acilistaKesilen: 0 });
  degisimler = [];
  durum.dinle((d) => { degisimler.push(d); });
});

const ac = (termId = T1, hedef: TerminalHedef = proje, uzaktan = true): void => {
  durum.acildi({ termId, hedef, hassasiyet: 'is', uzaktan, baslangic: 1_000_000 });
};
const durumu = (termId = T1): string | undefined => durum.oturumlar(0, 10).find((o) => o.termId === termId)?.durum;

describe('yanıt beklemesi ve iş girişi', () => {
  it('yanıt beklemesi: Stop girer; UserPromptSubmit, PreToolUse ve Enter çıkarır; Esc keser; yalnız geçişte bildirim', () => {
    ac();
    const durumlar = (): string[] => degisimler.map((d) => (d.tur === 'durum' ? d.oturum.durum : d.tur));
    durum.olay(T1, olay('Stop'));
    durum.olay(T1, olay('Stop'));
    expect(durumu()).toBe('yanitBekliyor');
    durum.olay(T1, olay('UserPromptSubmit'));
    expect(durumu()).toBe('calisiyor');
    durum.olay(T1, olay('Stop'));
    durum.olay(T1, olay('PreToolUse'));
    expect(durumu()).toBe('calisiyor');
    durum.olay(T1, olay('Stop'));
    // Bracketed paste içindeki satır sonu tur başlatmaz; ayrı Enter başlatır.
    durum.girdi(T1, '\x1b[200~a\rb\x1b[201~');
    expect(durumu()).toBe('yanitBekliyor');
    durum.girdi(T1, '\r');
    expect(durumu()).toBe('calisiyor');
    durum.girdi(T1, '\x1b');
    expect(durumu()).toBe('yanitBekliyor');
    expect(durumlar()).toEqual([
      'calisiyor', 'yanitBekliyor', 'calisiyor', 'yanitBekliyor', 'calisiyor', 'yanitBekliyor', 'calisiyor', 'yanitBekliyor',
    ]);
  });

  it('yazilabilirlik: yok → hazirDegil → hazir (SessionStart) → onayda → hazir', () => {
    expect(durum.yazilabilirlik(T1)).toBe('yok');
    ac();
    expect(durum.yazilabilirlik(T1)).toBe('hazirDegil');
    durum.olay(T1, olay('SessionStart'));
    expect(durum.yazilabilirlik(T1)).toBe('hazir');
    durum.olay(T1, olay('Stop'));
    expect(durum.yazilabilirlik(T1)).toBe('hazir');
    durum.olay(T1, olay('PermissionRequest'));
    expect(durum.yazilabilirlik(T1)).toBe('onayda');
    durum.olay(T1, olay('PostToolUse'));
    expect(durum.yazilabilirlik(T1)).toBe('hazir');
    durum.kapandi(T1, 'bitti', false);
    expect(durum.yazilabilirlik(T1)).toBe('yok');
  });

  it('RC adresi yalnız uzaktan oturumda çıktıdan yakalanır; resize sütunu günceller; kapanınca unutulur', () => {
    const URL_ = 'https://claude.ai/code/session_011CUabcDEF123xyz';
    ac(T1, proje, true);
    ac(T2, proje, false);
    durum.cikti(T1, 10, `at ${URL_}\r\n> `);
    durum.cikti(T2, 10, `at ${URL_}\r\n> `);
    expect(durum.adres(T1)).toBe(URL_);
    expect(durum.adres(T2)).toBeUndefined();
    const yeni = 'https://claude.ai/code/session_IkinciOturum12345678';
    durum.boyut(T1, 40);
    durum.cikti(T1, 10, new TextEncoder().encode(`${yeni.slice(0, 40)}\r\n${yeni.slice(40)}\r\n`));
    expect(durum.adres(T1)).toBe(yeni);
    expect(JSON.stringify(durum.oturumlar(0, 10))).not.toContain('claude.ai');
    durum.kapandi(T1, 'bitti', false);
    expect(durum.adres(T1)).toBeUndefined();
  });


  it('ciktiKanitiSarmala çıktı içeriğini ve resize sütununu adres tarayıcısına iletir', () => {
    const URL_ = 'https://claude.ai/code/session_SarmalaOturum1234';
    let veriFn: ((v: string | Uint8Array) => void) | undefined;
    const ham: PtySureci = {
      pid: 1, onData: (f) => { veriFn = f; }, onExit: () => undefined, pause: () => undefined, resume: () => undefined,
      write: () => undefined, resize: () => undefined, kill: () => undefined,
    };
    ac();
    const sarili = ciktiKanitiSarmala(ham, T1, durum);
    sarili.onData(() => undefined);
    sarili.resize(30, 24);
    veriFn?.(`${URL_.slice(0, 30)}\r\n${URL_.slice(30)}\r\n`);
    expect(durum.adres(T1)).toBe(URL_);
  });
});
