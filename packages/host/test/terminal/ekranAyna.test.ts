// Ekran aynası: PTY çıktısı headless xterm'e yazılır, görünen ekran düz satır döner; boyut izlenir, çıkışta atılır.
import { describe, expect, it } from 'vitest';
import { TERMINAL_TUSLARI } from '@ofis/mobil-protokol';
import { TerminalEkranAynasi, tusDizisi } from '../../src/terminal/ekranAyna.js';
import type { PtyCikisi, PtySureci } from '../../src/terminal/pty.js';

class SahtePty implements PtySureci {
  readonly pid = 1;
  readonly yazilan: string[] = [];
  readonly boyutlar: [number, number][] = [];
  #veri = new Set<(v: string | Uint8Array) => void>();
  #cikis = new Set<(c: PtyCikisi) => void>();
  onData(f: (v: string | Uint8Array) => void): () => void { this.#veri.add(f); return () => this.#veri.delete(f); }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(v: string): void { this.yazilan.push(v); }
  resize(c: number, r: number): void { this.boyutlar.push([c, r]); }
  kill(): void {}
  ver(v: string | Uint8Array): void { for (const f of this.#veri) f(v); }
  cik(): void { for (const f of [...this.#cikis]) f({ exitCode: 0 }); }
}

const T = '11111111-1111-4111-8111-111111111111';

describe('TerminalEkranAynasi', () => {
  it('ANSI renkleri atılır, satırlar düz metin, sondaki boş satırlar kırpılır, imleç satırı gelir', async () => {
    const ayna = new TerminalEkranAynasi();
    const pty = new SahtePty();
    const sarili = ayna.sarmala(pty, T, 40, 10);
    const gorulen: string[] = [];
    sarili.onData((v) => gorulen.push(String(v)));
    pty.ver('\x1b[1;31mDo you trust this folder?\x1b[0m\r\n');
    pty.ver(new TextEncoder().encode('\x1b[32m❯ 1. Yes, proceed\x1b[0m\r\n  2. No, exit'));
    expect(await ayna.ekran(T)).toEqual({
      satirlar: ['Do you trust this folder?', '❯ 1. Yes, proceed', '  2. No, exit'], sutun: 40, imlecSatir: 2,
    });
    // Akış davranışı aynen geçer.
    expect(gorulen).toHaveLength(2);
    sarili.write('\r');
    expect(pty.yazilan).toEqual(['\r']);
  });

  it('ekran temizleme ve imleç konumlandırma görünen alana yansır; boyut değişimi izlenir', async () => {
    const ayna = new TerminalEkranAynasi();
    const pty = new SahtePty();
    const sarili = ayna.sarmala(pty, T, 20, 4);
    pty.ver('eski\r\n\x1b[2J\x1b[Hyeni\x1b[3;1Hüçüncü');
    expect(await ayna.ekran(T)).toEqual({ satirlar: ['yeni', '', 'üçüncü'], sutun: 20, imlecSatir: 2 });
    sarili.resize(30, 6);
    expect(pty.boyutlar).toEqual([[30, 6]]);
    expect((await ayna.ekran(T))?.sutun).toBe(30);
  });

  it('kaydırılan çıktıda yalnız görünen alan; uzun satır ve 80 satır sınırı', async () => {
    const ayna = new TerminalEkranAynasi();
    const pty = new SahtePty();
    ayna.sarmala(pty, T, 400, 100);
    pty.ver(Array.from({ length: 120 }, (_, i) => `s${i}${i === 119 ? 'x'.repeat(390) : ''}`).join('\r\n'));
    const e = await ayna.ekran(T);
    expect(e?.satirlar).toHaveLength(80);
    expect(e?.satirlar[0]).toBe('s40');
    expect(e?.satirlar.at(-1)).toHaveLength(300);
    expect(e?.sutun).toBe(300);
    expect(e?.imlecSatir).toBe(79);
  });

  it('çıkışta ve kapatınca atılır; aynı termId yeniden açılınca yeni ayna', async () => {
    const ayna = new TerminalEkranAynasi();
    const pty = new SahtePty();
    ayna.sarmala(pty, T, 20, 4);
    pty.ver('bir');
    pty.cik();
    expect(await ayna.ekran(T)).toBeUndefined();
    const yeni = new SahtePty();
    ayna.sarmala(yeni, T, 20, 4);
    pty.ver('eski');
    yeni.ver('iki');
    expect((await ayna.ekran(T))?.satirlar).toEqual(['iki']);
    pty.cik();
    expect((await ayna.ekran(T))?.satirlar).toEqual(['iki']);
    ayna.hepsiniKapat();
    expect(await ayna.ekran(T)).toBeUndefined();
    expect(await ayna.ekran('yok')).toBeUndefined();
  });
});

describe('tusDizisi', () => {
  it('her tuşun ham dizisi', () => {
    expect(Object.fromEntries(TERMINAL_TUSLARI.map((t) => [t, tusDizisi(t)]))).toEqual({
      enter: '\r', esc: '\x1b', yukari: '\x1b[A', asagi: '\x1b[B', sol: '\x1b[D', sag: '\x1b[C', tab: '\t', bosluk: ' ',
      sil: '\x7f', 'ctrl-c': '\x03', 1: '1', 2: '2', 3: '3', 4: '4', 5: '5',
    });
  });
});
