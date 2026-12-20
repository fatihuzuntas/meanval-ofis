import { Buffer } from 'node:buffer';
import { expect } from 'vitest';
import type { ConfigYukleyici } from '../../src/config/yukleyici.js';

export function testOnayAnahtariAl(): Uint8Array {
  return Buffer.alloc(32, 42);
}

export async function kurulumOnayla(yukleyici: ConfigYukleyici): Promise<void> {
  const sonuc = await yukleyici.yukle();
  expect(sonuc.durum).toBe('onay_bekliyor');
  if (sonuc.durum !== 'onay_bekliyor') throw new Error('Kurulum onayı bekleniyordu');
  expect(yukleyici.bekleyenOnayiKabulEt(sonuc.bekleyen.ozet)).toBe(true);
}
