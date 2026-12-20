// MIME ve boyut koklama: uzantıya DEĞİL, dosyanın ilk baytlarına bakar (plan §23.4: "dosya uzantısından
// biçim varsayılmaz"). Harici kütüphane yok; yalnız başlık okur.
import type { ArtifactTuru } from '@ofis/contracts';

export interface MimeBilgisi {
  mime: string;
  kind: ArtifactTuru;
  uzanti: string;
  width: number | null;
  height: number | null;
}

const KOKU_BAYT = 256 * 1024;
export const KOKLAMA_BAYTI = KOKU_BAYT;

const ascii = (b: Uint8Array, bas: number, son: number): string => String.fromCharCode(...b.subarray(bas, son));
const u16be = (b: Uint8Array, o: number): number => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32be = (b: Uint8Array, o: number): number => (u16be(b, o) * 65536) + u16be(b, o + 2);
const u16le = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, o: number): number => u16le(b, o) | ((b[o + 2] ?? 0) << 16);
const boyut = (w: number, h: number): { width: number | null; height: number | null } =>
  w > 0 && h > 0 ? { width: w, height: h } : { width: null, height: null };

function jpegBoyutu(b: Uint8Array): { width: number | null; height: number | null } {
  let o = 2;
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) { o += 1; continue; }
    const m = b[o + 1] ?? 0;
    if (m === 0xff) { o += 1; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { o += 2; continue; }
    const uzunluk = u16be(b, o + 2);
    const sof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (sof) return boyut(u16be(b, o + 7), u16be(b, o + 5));
    o += 2 + Math.max(uzunluk, 2);
  }
  return { width: null, height: null };
}

function webpBoyutu(b: Uint8Array): { width: number | null; height: number | null } {
  const parca = ascii(b, 12, 16);
  if (parca === 'VP8X') return boyut(u24le(b, 24) + 1, u24le(b, 27) + 1);
  if (parca === 'VP8 ') return boyut(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  if (parca === 'VP8L') {
    const bit = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24);
    return boyut((bit & 0x3fff) + 1, ((bit >>> 14) & 0x3fff) + 1);
  }
  return { width: null, height: null };
}

function ooxml(b: Uint8Array): MimeBilgisi {
  const ham = ascii(b, 0, Math.min(b.length, 8192));
  const bilinen: Array<[string, string, string]> = [
    ['word/', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
    ['xl/', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
    ['ppt/', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ];
  for (const [iz, mime, uzanti] of bilinen) {
    if (ham.includes('[Content_Types].xml') && ham.includes(iz)) return { mime, kind: 'document', uzanti, width: null, height: null };
  }
  return { mime: 'application/zip', kind: 'other', uzanti: 'zip', width: null, height: null };
}

/** Tanınmazsa null (hata kartı). */
export function mimeKokla(b: Uint8Array): MimeBilgisi | null {
  const yok = { width: null, height: null };
  if (b.length >= 24 && ascii(b, 1, 4) === 'PNG' && b[0] === 0x89) {
    return { mime: 'image/png', kind: 'image', uzanti: 'png', ...boyut(u32be(b, 16), u32be(b, 20)) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { mime: 'image/jpeg', kind: 'image', uzanti: 'jpg', ...jpegBoyutu(b) };
  }
  const bas6 = ascii(b, 0, 6);
  if (bas6 === 'GIF87a' || bas6 === 'GIF89a') {
    return { mime: 'image/gif', kind: 'image', uzanti: 'gif', ...boyut(u16le(b, 6), u16le(b, 8)) };
  }
  if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') {
    return { mime: 'image/webp', kind: 'image', uzanti: 'webp', ...webpBoyutu(b) };
  }
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') {
    return { mime: 'audio/wav', kind: 'audio', uzanti: 'wav', ...yok };
  }
  if (ascii(b, 0, 5) === '%PDF-') return { mime: 'application/pdf', kind: 'document', uzanti: 'pdf', ...yok };
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') return { mime: 'video/mp4', kind: 'video', uzanti: 'mp4', ...yok };
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) {
    return { mime: 'audio/mpeg', kind: 'audio', uzanti: 'mp3', ...yok };
  }
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return ooxml(b);
  // SVG: metin; BOM/boşluktan sonra <svg ya da <?xml ... <svg
  const metin = ascii(b, 0, Math.min(b.length, 2048)).replace(/^ï»¿/, '').trimStart();
  if (/^<svg[\s>]/i.test(metin) || (/^<\?xml/i.test(metin) && /<svg[\s>]/i.test(metin))) {
    return { mime: 'image/svg+xml', kind: 'svg', uzanti: 'svg', ...yok };
  }
  return null;
}
