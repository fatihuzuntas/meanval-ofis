import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { IlanAyari, OfisYaml, TerminalBaslatParams, TerminalOturumDurumu } from '@ofis/contracts';
import type { IlanTerminali } from '../../../src/kisisel/ilan/servis.js';

export const ILAN_AYARI: IlanAyari = {
  etkin: true,
  arama: { anahtarKelimeler: ['TypeScript'] },
  olcutler: ['TypeScript', 'React'],
  esikPuan: 60,
};

export const ILAN_HESAPLARI: NonNullable<OfisYaml['hesaplar']> = [
  { id: 'claude-is', saglayici: 'claude', home: 'varsayilan' },
  { id: 'claude-kisisel', saglayici: 'claude', home: 'varsayilan', chromeCihazi: 'chrome-1' },
];

export const ilanSatiri = (o: Record<string, unknown>) => `${JSON.stringify(o)}\n`;

// Gerçek PTY açmaz: oturum durumu elle değiştirilir, kişisel kök geçici dizin altındadır.
export function sahteIlanTerminali(kok: string) {
  const durumlar = new Map<string, TerminalOturumDurumu>();
  const baslatilan: TerminalBaslatParams[] = [];
  const kapatilan: string[] = [];
  const s = { chromeBos: true };
  const terminal: IlanTerminali = {
    async baslat(p) {
      baslatilan.push(p);
      const termId = randomUUID();
      durumlar.set(termId, 'canli');
      return { termId, sessionId: randomUUID() };
    },
    async kokCoz(hedef) {
      const dizin = join(kok, hedef.tur === 'kisisel' ? hedef.konu : hedef.projeId);
      mkdirSync(dizin, { recursive: true, mode: 0o700 });
      return realpathSync(dizin);
    },
    async chromeBos() {
      return s.chromeBos;
    },
    oturumKapat(termId) {
      kapatilan.push(termId);
      if (durumlar.get(termId) !== 'canli') return { ok: false };
      durumlar.set(termId, 'bitti');
      return { ok: true };
    },
    oturumDurumu: (termId) => durumlar.get(termId),
  };
  return { terminal, durumlar, baslatilan, kapatilan, s };
}
