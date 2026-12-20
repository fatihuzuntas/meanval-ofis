// Röle hata tipi ve HTTP yanıt yardımcıları (mobil-uygulama §8).
import type { ServerResponse } from 'node:http';
import { ROLE_HATA_HTTP_DURUMU, type RoleHataKodu } from '@ofis/mobil-protokol';

/** Röle iş kurallarının hatası: HTTP'de `{hata: {kod, mesaj}}`, WS'te `hata {kod}`. */
export class RoleHatasi extends Error {
  readonly kod: RoleHataKodu;
  readonly durum: number;
  constructor(kod: RoleHataKodu, mesaj?: string, durum?: number) {
    super(mesaj ?? kod);
    this.name = 'RoleHatasi';
    this.kod = kod;
    this.durum = durum ?? ROLE_HATA_HTTP_DURUMU[kod];
  }
}

export function roleHatasiMi(h: unknown): h is RoleHatasi {
  return h instanceof RoleHatasi;
}

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
  "worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Her yanıtta bulunan güvenlik başlıkları. */
export function guvenlikBasliklari(res: ServerResponse): void {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

export function jsonYaz(res: ServerResponse, durum: number, govde: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const metin = JSON.stringify(govde);
  guvenlikBasliklari(res);
  res.writeHead(durum, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(metin),
    'Cache-Control': 'no-store',
  });
  res.end(metin);
}

export function hataYaz(res: ServerResponse, kod: RoleHataKodu, mesaj?: string, durum?: number): void {
  jsonYaz(res, durum ?? ROLE_HATA_HTTP_DURUMU[kod], { hata: { kod, mesaj: (mesaj ?? kod).slice(0, 500) } });
}
