// Pencere rolü (ana / ayrık terminal) ve ayrık pencerenin dar çağrı listesi (saf).
import { describe, expect, it } from 'vitest';
import type { WebContents } from 'electron';
import { pencereRolu, terminalPenceresiCagirabilirMi } from '../src/main/pencereYetkisi.js';

const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;

function sahteWc(url: string) {
  const mainFrame = { url };
  return { wc: { mainFrame } as unknown as WebContents, mainFrame };
}

describe('pencereRolu', () => {
  it('ana ve ayrık pencerenin izinli ana çerçevesini ayırır; başka her şey null', () => {
    const ana = sahteWc(izinli.url);
    const trm = sahteWc(izinli.url);
    const yabanci = sahteWc(izinli.url);
    expect(pencereRolu({ sender: ana.wc, senderFrame: ana.mainFrame }, ana.wc, trm.wc, izinli)).toBe('ana');
    expect(pencereRolu({ sender: trm.wc, senderFrame: trm.mainFrame }, ana.wc, trm.wc, izinli)).toBe('terminal');
    expect(pencereRolu({ sender: trm.wc, senderFrame: trm.mainFrame }, ana.wc, null, izinli)).toBeNull();
    expect(pencereRolu({ sender: yabanci.wc, senderFrame: yabanci.mainFrame }, ana.wc, trm.wc, izinli)).toBeNull();
    // Alt çerçeve, null çerçeve ve izinli olmayan kaynak.
    expect(pencereRolu({ sender: trm.wc, senderFrame: { url: izinli.url } }, ana.wc, trm.wc, izinli)).toBeNull();
    expect(pencereRolu({ sender: trm.wc, senderFrame: null }, ana.wc, trm.wc, izinli)).toBeNull();
    trm.mainFrame.url = 'https://saldirgan.example/';
    expect(pencereRolu({ sender: trm.wc, senderFrame: trm.mainFrame }, ana.wc, trm.wc, izinli)).toBeNull();
    expect(pencereRolu({ sender: ana.wc, senderFrame: ana.mainFrame }, null, null, izinli)).toBeNull();
  });
});

describe('terminalPenceresiCagirabilirMi', () => {
  it('terminal.* ve dar listeyi açar, gerisini kapatır', () => {
    for (const m of ['terminal.abone', 'terminal.liste', 'terminal.baslat', 'ofis.durum', 'ek.yukle', 'proje.pano', 'kaynak.durum']) {
      expect(terminalPenceresiCagirabilirMi(m), m).toBe(true);
    }
    for (const m of ['gorev.liste', 'hesap.liste', 'hesap.ekle', 'ofis.kayitModu', 'gorev.uzaktanAdres', 'terminalx.abone']) {
      expect(terminalPenceresiCagirabilirMi(m), m).toBe(false);
    }
  });
});
