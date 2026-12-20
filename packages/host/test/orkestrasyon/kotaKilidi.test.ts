// Süren limit kısalmaz: ikinci red, `limitIsaretle` ve Claude/agy yoklaması daha geç bitişi korur.
import { describe, expect, it } from 'vitest';
import { HesapKotasi } from '../../src/orkestrasyon/kota.js';
import { testDb } from './yardimci.js';

const T = Date.parse('2026-11-24T09:00:00Z');
const DK = 60_000;
const SA = 60 * DK;

function kur() {
  const zaman = { saat: T };
  const k = new HesapKotasi(testDb(), () => zaman.saat);
  return { k, zaman };
}

function red(accountId: string, window: string, resetsAt: number) {
  return {
    type: 'rate_limit' as const, provider: 'claude' as const, accountId, runId: 'r', seq: 0, ts: T, window,
    status: 'rejected' as const, resetsAt,
  };
}

describe('kota kilidi kısalmaz', () => {
  it.each([
    ['uzun önce', [['five_hour', T + 5 * SA], ['seven_day', T + SA]]],
    ['kısa önce', [['seven_day', T + SA], ['five_hour', T + 5 * SA]]],
  ] as const)('ikinci red süren daha geç limiti kısaltmaz (%s)', (_ad, sira) => {
    const { k, zaman } = kur();
    for (const [pencere, bitis] of sira) k.kosuGozlemi(red('claude-ana', pencere, bitis));
    expect(k.limitBitisi('claude-ana')).toBe(T + 5 * SA);
    zaman.saat = T + 4 * SA + 59 * DK;
    expect(k.uygunMu('claude-ana')).toBe(false);
    zaman.saat = T + 5 * SA;
    expect(k.uygunMu('claude-ana')).toBe(true);
  });

  it('limitIsaretle daha erken bitişle süren limiti kısaltmaz', () => {
    const { k } = kur();
    k.kosuGozlemi(red('claude-ana', 'five_hour', T + 5 * SA));
    k.limitIsaretle('claude-ana', T + SA);
    expect(k.limitBitisi('claude-ana')).toBe(T + 5 * SA);
  });

  it('resetsAt vermeyen limitli yoklama kilidi her seferinde uzatmaz', () => {
    const { k, zaman } = kur();
    for (const dk of [0, 10, 20]) {
      zaman.saat = T + dk * DK;
      k.yoklamaYaz('claude-ana', { hesapId: 'claude-ana', durum: 'limitli' });
    }
    expect(k.limitBitisi('claude-ana')).toBe(T + 60 * DK);
  });

  it('resetsAt veren Claude yoklaması süren daha geç limiti kısaltmaz', () => {
    const { k, zaman } = kur();
    k.kosuGozlemi(red('claude-ana', 'seven_day', T + 72 * SA));
    k.kosuGozlemi(red('claude-ana', 'five_hour', T + SA));
    zaman.saat = T + 10 * DK;
    k.yoklamaYaz('claude-ana', { hesapId: 'claude-ana', durum: 'limitli', resetsAt: (T + SA) / 1000 }, true);
    expect(k.limitBitisi('claude-ana')).toBe(T + 72 * SA);
    zaman.saat = T + SA + DK;
    expect(k.uygunMu('claude-ana')).toBe(false);
  });

  it('kotayı bilen yoklama (Codex) limiti kısaltabilir', () => {
    const { k, zaman } = kur();
    k.kosuGozlemi(red('codex-ana', 'seven_day', T + 72 * SA));
    zaman.saat = T + 10 * DK;
    k.yoklamaYaz('codex-ana', { hesapId: 'codex-ana', durum: 'limitli', resetsAt: (T + SA) / 1000 });
    expect(k.limitBitisi('codex-ana')).toBe(T + SA);
  });

  it('geçmiş sıfırlanmalı limitli yoklama kilidi geçmişe yazmaz, varsayılan bekleme kadar kilitler', () => {
    const { k } = kur();
    k.yoklamaYaz('claude-ana', { hesapId: 'claude-ana', durum: 'limitli', resetsAt: (T - 10 * DK) / 1000 }, true);
    expect(k.limitBitisi('claude-ana')).toBe(T + 60 * DK);
    expect(k.uygunMu('claude-ana')).toBe(false);
  });

  it('başka hesabı etkilemez', () => {
    const { k } = kur();
    k.kosuGozlemi(red('claude-ana', 'five_hour', T + 5 * SA));
    k.kosuGozlemi(red('claude-yan', 'seven_day', T + SA));
    k.limitIsaretle('claude-yan', T + 2 * SA);
    expect(k.limitBitisi('claude-ana')).toBe(T + 5 * SA);
    expect(k.limitBitisi('claude-yan')).toBe(T + 2 * SA);
    expect(k.uygunMu('baska-hesap')).toBe(true);
    expect(k.limitBitisi('baska-hesap')).toBeNull();
  });
});
