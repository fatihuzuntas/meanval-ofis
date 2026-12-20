// Prestijli kurum amblem tabelası dokuları: CSP altında URL kullanmadan Blob -> ImageBitmap -> CanvasTexture.
import { CanvasTexture, ClampToEdgeWrapping, SRGBColorSpace } from 'three';
import * as amblemVarlik from '../varlik/amblem/index.js';

const BOYUT = 512;
const ZEMIN_RENK = '#18202c';
const PIRINC_RENK = '#C9A86A';
const PIRINC_INCE = 'rgba(201, 168, 106, 0.45)';
const KREM_PANEL = '#f5f1e6';
const KREM_KENAR = 'rgba(201, 168, 106, 0.55)';
const DESEN_KOYU = '#1c2636';

const PANEL_KENAR = 76;
const PANEL_BOYUT = BOYUT - PANEL_KENAR * 2;
const PANEL_YARICAP = 28;
const LOGO_DOLGU = 36;
const LOGO_KUTU = PANEL_BOYUT - LOGO_DOLGU * 2;

function tuval(boyut: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = boyut;
  c.height = boyut;
  const ctx = c.getContext('2d');
  return ctx ? [c, ctx] : null;
}

function doku(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.wrapS = ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function yuvarlatilmisKutuYolu(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  genislik: number,
  yukseklik: number,
  yaricap: number,
): void {
  const r = Math.min(yaricap, genislik / 2, yukseklik / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + genislik, y, x + genislik, y + yukseklik, r);
  ctx.arcTo(x + genislik, y + yukseklik, x, y + yukseklik, r);
  ctx.arcTo(x, y + yukseklik, x, y, r);
  ctx.arcTo(x, y, x + genislik, y, r);
  ctx.closePath();
}

function tabelaTabaniCiz(ctx: CanvasRenderingContext2D): void {
  // Koyu lacivert/antrasit zemin.
  ctx.fillStyle = ZEMIN_RENK;
  ctx.fillRect(0, 0, BOYUT, BOYUT);

  // Dış ince pirinç çerçeve ve iç vurgu çizgisi.
  ctx.strokeStyle = PIRINC_RENK;
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, BOYUT - 40, BOYUT - 40);

  ctx.strokeStyle = PIRINC_INCE;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(30, 30, BOYUT - 60, BOYUT - 60);

  // Ortada açık krem yuvarlatılmış panel.
  yuvarlatilmisKutuYolu(ctx, PANEL_KENAR, PANEL_KENAR, PANEL_BOYUT, PANEL_BOYUT, PANEL_YARICAP);
  ctx.fillStyle = KREM_PANEL;
  ctx.fill();
  ctx.strokeStyle = KREM_KENAR;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function elmasCiz(ctx: CanvasRenderingContext2D, merkez: number, yari: number): void {
  ctx.beginPath();
  ctx.moveTo(merkez, merkez - yari);
  ctx.lineTo(merkez + yari, merkez);
  ctx.lineTo(merkez, merkez + yari);
  ctx.lineTo(merkez - yari, merkez);
  ctx.closePath();
}

/** Aynı çerçeveli tabela üzerinde harf/ad içermeyen nötr geometrik amblem (kayıt modunda da güvenli). */
export function yedekAmblem(): CanvasTexture | null {
  const t = tuval(BOYUT);
  if (!t) return null;
  const [c, ctx] = t;
  tabelaTabaniCiz(ctx);

  const merkez = BOYUT / 2;
  elmasCiz(ctx, merkez, 96);
  ctx.strokeStyle = DESEN_KOYU;
  ctx.lineWidth = 6;
  ctx.stroke();

  elmasCiz(ctx, merkez, 58);
  ctx.strokeStyle = PIRINC_RENK;
  ctx.lineWidth = 4;
  ctx.stroke();

  elmasCiz(ctx, merkez, 18);
  ctx.fillStyle = DESEN_KOYU;
  ctx.fill();

  return doku(c);
}

function amblemTabelasi(gorsel: ImageBitmap): CanvasTexture | null {
  if (gorsel.width <= 0 || gorsel.height <= 0) return yedekAmblem();
  const t = tuval(BOYUT);
  if (!t) return null;
  const [c, ctx] = t;
  tabelaTabaniCiz(ctx);

  // En-boy oranını koruyarak açık krem panel içine ortala.
  const olcek = Math.min(LOGO_KUTU / gorsel.width, LOGO_KUTU / gorsel.height);
  const cizGenislik = gorsel.width * olcek;
  const cizYukseklik = gorsel.height * olcek;
  const x = (BOYUT - cizGenislik) / 2;
  const y = (BOYUT - cizYukseklik) / 2;
  ctx.drawImage(gorsel, x, y, cizGenislik, cizYukseklik);
  return doku(c);
}

/**
 * Paketli olmayan amblemin baytlarını host'tan (`sahne.amblem`) getirir; yoksa ya da okunamazsa `null`. Önbellek
 * ve istek tekilleştirme çağıran tarafta (oturumda anahtar başına bir istek).
 */
export type UzakAmblemKaynagi = (anahtar: string) => Promise<Uint8Array<ArrayBuffer> | null>;

async function tekAmblemUret(
  anahtar: string, sinyal: AbortSignal | undefined, uzak: UzakAmblemKaynagi | undefined,
): Promise<CanvasTexture | null> {
  let bayt = amblemVarlik.amblemBaytlari(anahtar);
  if (!bayt && uzak) {
    bayt = await uzak(anahtar);
    if (sinyal?.aborted === true) return null;
  }
  if (!bayt || typeof createImageBitmap !== 'function') return yedekAmblem();

  try {
    const blob = new Blob([bayt], { type: 'image/png' });
    const gorsel = await createImageBitmap(blob);
    try {
      // Çözüm sürerken iptal (kayıt modu): bitmap kapanır, doku üretilmez.
      if (sinyal?.aborted === true) return null;
      return amblemTabelasi(gorsel);
    } finally {
      if (typeof gorsel.close === 'function') gorsel.close();
    }
  } catch {
    return yedekAmblem();
  }
}

/**
 * Verilen amblem anahtarları için tabela dokuları üretir.
 * Paketli olmayan anahtarlar `uzak` kaynaktan istenir (verilmezse nötr amblem). Kayıt modunda hiçbir bayt çözülmez ve boş `Map` döner (çift koruma). `sinyal` her anahtardan önce ve bitmap
 * çözüldükten sonra denetlenir; iptalde üretilmiş dokular bırakılır, boş `Map` döner.
 */
export async function amblemDokulariUret(
  anahtarlar: readonly string[],
  kayitModu: boolean,
  sinyal?: AbortSignal,
  uzak?: UzakAmblemKaynagi,
): Promise<Map<string, CanvasTexture>> {
  const sonuc = new Map<string, CanvasTexture>();
  if (kayitModu) return sonuc;

  for (const anahtar of anahtarlar) {
    if (sinyal?.aborted === true) break;
    if (sonuc.has(anahtar)) continue;
    const uretilen = await tekAmblemUret(anahtar, sinyal, uzak);
    if (uretilen !== null) sonuc.set(anahtar, uretilen);
  }
  if (sinyal?.aborted === true) {
    for (const t of sonuc.values()) t.dispose();
    sonuc.clear();
  }
  return sonuc;
}
