// Prosedürel zemin dokuları (plan §12.3): meşe parke ve açık gri halı, `CanvasTexture` ile; dosya yok.
import { CanvasTexture, ClampToEdgeWrapping, RepeatWrapping, SRGBColorSpace } from 'three';
import type { Dokular } from '../kur/yapi.js';
import { PATRON_GENEL_ETIKET } from '../mantik/patron.js';
import { kimlikHash } from '../mantik/renk.js';

function tuval(boyut: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  const c = document.createElement('canvas');
  c.width = boyut;
  c.height = boyut;
  const ctx = c.getContext('2d');
  return ctx ? [c, ctx] : null;
}

function doku(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function parke(): CanvasTexture | null {
  const t = tuval(256);
  if (!t) return null;
  const [c, ctx] = t;
  const tahta = 32;
  for (let sira = 0; sira < 256 / tahta; sira++) {
    const kayma = (sira % 2) * 96;
    for (let x = -kayma; x < 256; x += 192) {
      const h = kimlikHash(`${sira}:${x}`);
      const ton = 150 + (h % 30);
      ctx.fillStyle = `rgb(${ton + 30}, ${ton - 10}, ${ton - 60})`;
      ctx.fillRect(x, sira * tahta, 192, tahta);
      ctx.strokeStyle = 'rgba(60, 35, 15, 0.35)';
      ctx.strokeRect(x + 0.5, sira * tahta + 0.5, 191, tahta - 1);
    }
  }
  return doku(c);
}

function hali(): CanvasTexture | null {
  const t = tuval(128);
  if (!t) return null;
  const [c, ctx] = t;
  ctx.fillStyle = '#c9ccd1';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const h = kimlikHash(`h${i}`);
    ctx.fillStyle = h % 2 === 0 ? 'rgba(255,255,255,0.18)' : 'rgba(90,95,105,0.12)';
    ctx.fillRect(h % 128, (h >>> 8) % 128, 1, 1);
  }
  return doku(c);
}

/** Zemin yazısı: "YENİ İŞ" (hazır/geçici pod ve boş Yeni İş bölgesi işareti). */
function geciciYazi(): CanvasTexture | null {
  const t = tuval(256);
  if (!t) return null;
  const [c, ctx] = t;
  c.height = 72;
  ctx.clearRect(0, 0, 256, 72);
  ctx.strokeStyle = 'rgba(242, 153, 74, 0.95)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 64);
  ctx.fillStyle = 'rgba(242, 153, 74, 0.95)';
  ctx.font = '600 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('YENİ İŞ', 128, 38);
  const d = doku(c);
  d.wrapS = ClampToEdgeWrapping;
  d.wrapT = ClampToEdgeWrapping;
  return d;
}

/** Ofis tabelası: koyu zemin üstünde ince çizgi ve yazı; kayıt modunda kurum adı yazılmaz. */
function tabela(kayitModu: boolean): CanvasTexture | null {
  const t = tuval(512);
  if (!t) return null;
  const [c, ctx] = t;
  c.height = 212;
  ctx.fillStyle = '#1e232a';
  ctx.fillRect(0, 0, 512, 212);
  ctx.strokeStyle = '#c7a27a';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, 484, 184);
  ctx.fillStyle = '#f4f1ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 64px system-ui, sans-serif';
  ctx.fillText(kayitModu ? 'OFİS' : 'MEANVAL', 256, kayitModu ? 106 : 92);
  if (!kayitModu) {
    ctx.font = '400 30px system-ui, sans-serif';
    ctx.fillStyle = '#c7a27a';
    ctx.fillText('O F İ S', 256, 150);
  }
  const d = doku(c);
  d.wrapS = ClampToEdgeWrapping;
  d.wrapT = ClampToEdgeWrapping;
  return d;
}

/**
 * Patron Odası duvarındaki isim tabelası ve patron hapı metni (22 Kas 2026). Ad koda gömülü değildir: host
 * `sahne.yerlesim` yanıtındaki `sahip.ad` (ofis.yaml `ofis.sahip`) parametre olarak gelir. Sahip adı yoksa ya da
 * kayıt modundaysa ne doku ne hap metni üretilir.
 */

/** İsim tabelası: ofis tabelasıyla aynı palet. */
function isimTabelasi(ad: string): CanvasTexture | null {
  const t = tuval(1024);
  if (!t) return null;
  const [c, ctx] = t;
  c.height = 256;
  ctx.fillStyle = '#1e232a';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#c7a27a';
  ctx.lineWidth = 5;
  ctx.strokeRect(16, 16, 992, 224);
  ctx.fillStyle = '#f4f1ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 96px system-ui, sans-serif';
  // Uzun ad tabelaya sığsın diye yatayda sıkıştırılır (maxWidth).
  ctx.fillText(ad, 512, 132, 940);
  const d = doku(c);
  d.wrapS = ClampToEdgeWrapping;
  d.wrapT = ClampToEdgeWrapping;
  return d;
}

/** Patron hapı metni: kayıt modunda ya da sahip adı yoksa genel sözcük; ad yalnız kayıt modu açıkça kapalıyken. */
export function patronEtiketi(kayitModu = true, sahipAdi?: string | null): string {
  return kayitModu || !sahipAdi ? PATRON_GENEL_ETIKET : sahipAdi;
}

/** İsim tabelası yalnız kayıt modu kapalıyken ve sahip adı varken üretilir; yoksa `isim` null kalır (tabela kurulmaz). */
export function dokulariUret(kayitModu = true, sahipAdi?: string | null): Dokular {
  const isim = kayitModu || !sahipAdi ? null : isimTabelasi(sahipAdi);
  return { parke: parke(), hali: hali(), gecici: geciciYazi(), tabela: tabela(kayitModu), isim };
}
