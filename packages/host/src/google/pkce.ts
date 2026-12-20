// OAuth PKCE (RFC 7636, S256) ve `state` üretimi. Değerler base64url'dir (redact hex kuralına takılmaz).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export interface PkceCifti {
  dogrulayici: string;
  meydanOkuma: string;
  durum: string;
}

export function pkceUret(): PkceCifti {
  const dogrulayici = randomBytes(48).toString('base64url');
  const meydanOkuma = createHash('sha256').update(dogrulayici, 'ascii').digest('base64url');
  return { dogrulayici, meydanOkuma, durum: randomBytes(24).toString('base64url') };
}

/** Sabit zamanlı karşılaştırma; uzunluk farkı da false. */
export function durumEsit(beklenen: string, gelen: string): boolean {
  const a = Buffer.from(beklenen, 'utf8');
  const b = Buffer.from(gelen, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
