// Web Push abonelik uç noktası şeması (yükler ve röle ortak kullanır).
import { z } from 'zod';

function loopbackMu(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

/** Push uç noktası: https; geliştirmede loopback http. */
export const PushUcSemasi = z
  .string()
  .max(2048)
  .refine((deger) => {
    try {
      const u = new URL(deger);
      if (u.username !== '' || u.password !== '') return false;
      return u.protocol === 'https:' || (u.protocol === 'http:' && loopbackMu(u.hostname));
    } catch {
      return false;
    }
  }, 'push uç noktası https olmalı');
