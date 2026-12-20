// Mobilya ve dekor örnek listeleri (plan §12.2-§12.3, M8): masa, koltuk, laptop/monitör, dosya kutusu,
// oda rafları, saksı bitkileri, kahve köşesi, salon ve arşiv dekoru, lambalar; özel odalar odaDekor.ts'te,
// salon dekor hücreleri salonDekorOrnek.ts'te. Saf: aynı yerleşim aynı sıra
// (indeks haritaları geçiş boyunca geçerli kalır).
import type { Yer, Yerlesim } from '@ofis/yerlesim';
import { MASA_YUKSEKLIK, RENK } from '../mantik/sabitler.js';
import { guvenliRenk, kimlikHash } from '../mantik/renk.js';
import type { Ornek } from './kume.js';
import { TERMINAL_YUKSEKLIK, ziyaretciYerleri } from '../mantik/ziyaretci.js';
import { lamba } from './dekorYardim.js';
import { masaDekoru } from './masaDekor.js';
import { odaDekoru } from './odaDekor.js';
import { salonDekorOrnekleri } from './salonDekorOrnek.js';

export interface Nokta3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface MobilyaOrnekleri {
  readonly kutular: Ornek[];
  readonly koltuklar: Ornek[];
  readonly kanepeler: Ornek[];
  readonly laptoplar: Ornek[];
  readonly laptopEkranlari: Ornek[];
  readonly laptopIndeksi: Map<string, number>;
  readonly monitorler: Ornek[];
  readonly monitorIndeksi: Map<string, number>;
  readonly dosyaKutulari: Ornek[];
  readonly ledler: Ornek[];
  readonly ledIndeksi: Map<string, number>;
  readonly uygulamaNoktasi: Map<string, Nokta3>;
  readonly bitkiler: Ornek[];
  /** Lamba başlıkları (akşam ışıklı). */
  readonly lambalar: Ornek[];
  /** Akşam nokta ışıkları için aday konumlar (en çok 4 kullanılır). */
  readonly isikNoktalari: Nokta3[];
}

const LAPTOP_UZAKLIK: Readonly<Partial<Record<Yer['tur'], number>>> = { koltuk: 0.72, 'pod-koltuk': 0.6, okuma: 0.6 };
const KITAP_RENKLERI = ['#8c5a3c', '#3d5a80', '#c9814f', '#5b7f5a', '#d9c9a3'] as const;
const KORIDOR_BITKI_ARALIK = 9;
/** Kapının bu satırın koridoruna ait sayılması için z uzaklığı (koridor genişliği). */
const KORIDOR_YAKIN = 3.2;

const ileri = (yon: number, u: number): { dx: number; dz: number } => ({ dx: Math.sin(yon) * u, dz: Math.cos(yon) * u });
const sag = (yon: number, u: number): { dx: number; dz: number } => ({ dx: Math.cos(yon) * u, dz: -Math.sin(yon) * u });

/** Oda rafı: arka duvara yaslı alçak kitaplık; kitaplar hash'ten renk alır. */
function odaRafi(o: MobilyaOrnekleri, odaId: string, x: number, z: number): void {
  o.kutular.push({ x, y: 0.45, z, sx: 1.3, sy: 0.9, sz: 0.34, renk: RENK.raf });
  for (let i = 0; i < 6; i++) {
    const h = kimlikHash(`${odaId}:${i}`);
    o.kutular.push({ x: x - 0.5 + i * 0.2, y: 0.9 + 0.13, z, sx: 0.12, sy: 0.24 + (h % 5) * 0.015, sz: 0.24, renk: KITAP_RENKLERI[h % KITAP_RENKLERI.length] ?? RENK.kitap });
  }
}

/**
 * Satır koridorları: duvar dibinde aralıklı saksı bitkileri (yalnız o satırın kapı önlerini kapatmaz); satır
 * ortak alandan kısaysa koridorun açık ucuna da bir bitki.
 */
function koridorBitkileri(o: MobilyaOrnekleri, y: Yerlesim): void {
  const satirlar = new Map<number, { z: number; bas: number; son: number }>();
  for (const k of y.kanatlar) {
    const s = satirlar.get(k.satir);
    satirlar.set(k.satir, { z: k.koridorZ, bas: Math.min(s?.bas ?? Infinity, k.sinir.x0), son: Math.max(s?.son ?? 0, k.sinir.x1) });
  }
  for (const { z, bas, son } of satirlar.values()) {
    const kz = z - 1.25;
    for (let x = bas + 4; x < son - 2; x += KORIDOR_BITKI_ARALIK) {
      if (y.kapilar.some((k) => k.eksen === 'x' && Math.abs(k.z - z) < KORIDOR_YAKIN && Math.abs(k.x - x) < 1.4)) continue;
      o.bitkiler.push({ x, y: 0, z: kz, sx: 0.8, sy: 0.8, sz: 0.8 });
    }
    if (y.sinirlar.yan.x0 - son > 3) o.bitkiler.push({ x: son + 1, y: 0, z: z - 2.2, sx: 0.8, sy: 0.8, sz: 0.8 });
  }
}

function kahveKosesi(o: MobilyaOrnekleri, y: Yerlesim): void {
  const kk = y.yanBina.kahveKosesi;
  o.kutular.push(
    { x: kk.x, y: 0.45, z: kk.z, sx: 1.4, sy: 0.9, sz: 0.6, renk: RENK.kahve },
    { x: kk.x, y: 0.92, z: kk.z, sx: 1.46, sy: 0.04, sz: 0.64, renk: '#e8e2d6' },
    { x: kk.x - 0.35, y: 1.12, z: kk.z - 0.08, sx: 0.32, sy: 0.38, sz: 0.3, renk: RENK.laptop },
    { x: kk.x - 0.35, y: 1.0, z: kk.z + 0.08, sx: 0.08, sy: 0.08, sz: 0.08, renk: '#f4f1ea' },
    { x: kk.x + 0.15, y: 0.98, z: kk.z, sx: 0.08, sy: 0.1, sz: 0.08, renk: '#f4f1ea' },
    { x: kk.x + 0.32, y: 0.98, z: kk.z + 0.05, sx: 0.08, sy: 0.1, sz: 0.08, renk: '#d96a4f' },
    { x: kk.x, y: 1.75, z: kk.z - 0.18, sx: 1.4, sy: 0.5, sz: 0.3, renk: RENK.kahve },
    { x: kk.x - 1.05, y: 0.85, z: kk.z - 0.05, sx: 0.6, sy: 1.7, sz: 0.6, renk: '#d6dade' },
  );
  for (const dx of [-0.4, 0.3]) o.kutular.push({ x: kk.x + dx, y: 0.36, z: kk.z + 0.75, sx: 0.34, sy: 0.04, sz: 0.34, renk: RENK.koltuk }, { x: kk.x + dx, y: 0.18, z: kk.z + 0.75, sx: 0.05, sy: 0.36, sz: 0.05, renk: RENK.cerceve });
  o.bitkiler.push({ x: kk.x + 1.25, y: 0, z: kk.z - 0.05, sx: 0.8, sy: 0.8, sz: 0.8 }, { x: kk.x - 1.55, y: 0, z: kk.z + 0.9, sx: 0.7, sy: 0.7, sz: 0.7 });
  lamba(o, kk.x + 1.5, kk.z + 0.9, 1.6, true);
}

export function mobilyaOrnekleri(y: Yerlesim): MobilyaOrnekleri {
  const o: MobilyaOrnekleri = {
    kutular: [], koltuklar: [], kanepeler: [], laptoplar: [], laptopEkranlari: [], laptopIndeksi: new Map(), monitorler: [],
    monitorIndeksi: new Map(), dosyaKutulari: [], ledler: [], ledIndeksi: new Map(), uygulamaNoktasi: new Map(), bitkiler: [],
    lambalar: [], isikNoktalari: [],
  };
  // Odalar: uzun ortak masa, masa lambası, köşe bitkisi ve arka duvarda raf.
  for (const r of y.odalar) {
    if (odaDekoru(o, r, y.kanatlar.find((k) => k.id === r.kanatId)?.renk ?? null)) continue;
    const m = r.masa;
    const cx = (m.x0 + m.x1) / 2;
    const cz = (m.z0 + m.z1) / 2;
    const w = m.x1 - m.x0;
    const d = m.z1 - m.z0;
    o.kutular.push({ x: cx, y: MASA_YUKSEKLIK - 0.025, z: cz, sx: w, sy: 0.05, sz: d, renk: RENK.masa });
    for (const x of [m.x0 + 0.06, m.x1 - 0.06]) o.kutular.push({ x, y: (MASA_YUKSEKLIK - 0.05) / 2, z: cz, sx: 0.05, sy: MASA_YUKSEKLIK - 0.05, sz: d * 0.85, renk: RENK.masa });
    const uzakZ = r.taraf === 'kuzey' ? r.sinir.z0 + 0.45 : r.sinir.z1 - 0.45;
    o.bitkiler.push({ x: r.sinir.x0 + 0.45, y: 0, z: uzakZ });
    if (r.sinir.x1 - r.sinir.x0 > 3.2) odaRafi(o, r.id, r.sinir.x1 - 1.0, r.taraf === 'kuzey' ? r.sinir.z0 + 0.25 : r.sinir.z1 - 0.25);
    o.lambalar.push({ x: m.x1 - 0.2, y: MASA_YUKSEKLIK + 0.38, z: cz, sx: 0.7, sy: 0.7, sz: 0.7, renk: RENK.lambaKapali });
    o.kutular.push({ x: m.x1 - 0.2, y: MASA_YUKSEKLIK + 0.18, z: cz, sx: 0.03, sy: 0.36, sz: 0.03, renk: RENK.cerceve });
    if (r.gm) o.isikNoktalari.push({ x: cx, y: 2.2, z: cz });
  }

  for (const r of y.yerler) {
    const fwd = (u: number): { dx: number; dz: number } => ileri(r.yon, u);
    if (r.tur === 'koltuk' || r.tur === 'pod-koltuk' || r.tur === 'pod-misafir' || r.tur === 'okuma') o.koltuklar.push({ x: r.x, y: 0, z: r.z, ry: r.yon });
    if (r.tur === 'kanepe') o.kanepeler.push({ x: r.x, y: 0, z: r.z, ry: r.yon });
    const laptopU = LAPTOP_UZAKLIK[r.tur];
    // Yeni İş'in boş (hazır) pod masası boş kalır: laptop yalnız sahibi olan pod'da.
    const hazirPod = r.tur === 'pod-koltuk' && r.sahip === null && r.projeId === null;
    if (laptopU !== undefined && !hazirPod) {
      const f = fwd(laptopU);
      const l = { x: r.x + f.dx, y: MASA_YUKSEKLIK, z: r.z + f.dz, ry: r.yon };
      o.laptopIndeksi.set(r.id, o.laptoplar.length);
      o.laptoplar.push(l);
      o.laptopEkranlari.push({ ...l, renk: 0x2c3846 });
    }
    if (r.tur === 'pod-koltuk' || r.tur === 'okuma') {
      // Pod katlanır masası / arşiv okuma masası (ve okuma lambası).
      const f = fwd(r.tur === 'okuma' ? 0.62 : 0.7);
      o.kutular.push({ x: r.x + f.dx, y: MASA_YUKSEKLIK - 0.025, z: r.z + f.dz, sx: 0.9, sy: 0.05, sz: 0.62, ry: r.yon + Math.PI / 2, renk: RENK.masa });
      o.kutular.push({ x: r.x + f.dx, y: (MASA_YUKSEKLIK - 0.05) / 2, z: r.z + f.dz, sx: 0.06, sy: MASA_YUKSEKLIK - 0.05, sz: 0.06, renk: RENK.cerceve });
      if (r.tur === 'okuma') {
        const s = sag(r.yon, 0.45);
        o.lambalar.push({ x: r.x + f.dx + s.dx, y: MASA_YUKSEKLIK + 0.42, z: r.z + f.dz + s.dz, sx: 0.7, sy: 0.7, sz: 0.7, renk: RENK.lambaKapali });
        o.isikNoktalari.push({ x: r.x + f.dx, y: 1.8, z: r.z + f.dz });
      }
    }
    if (r.tur === 'koltuk' && r.projeId !== null) {
      const f = fwd(0.95);
      const s = sag(r.yon, 0.42);
      const mo = { x: r.x + f.dx + s.dx, y: MASA_YUKSEKLIK, z: r.z + f.dz + s.dz, ry: r.yon };
      o.monitorIndeksi.set(r.projeId, o.monitorler.length);
      o.monitorler.push(mo);
      o.uygulamaNoktasi.set(r.projeId, { x: mo.x, y: 1.55, z: mo.z });
    }
    if (r.tur === 'raf-kutu' && r.projeId !== null) {
      const yk = 0.12 + r.seviye * 0.45 + 0.15;
      o.dosyaKutulari.push({ x: r.x, y: yk, z: r.z, sx: 0.34, sy: 0.28, sz: 0.38, renk: guvenliRenk(r.renk, RENK.raf) });
      o.ledIndeksi.set(r.projeId, o.ledler.length);
      o.ledler.push({ x: r.x + 0.1, y: yk + 0.06, z: r.z + 0.2, sx: 0.05, sy: 0.05, sz: 0.02, renk: RENK.ledKapali });
      o.uygulamaNoktasi.set(r.projeId, { x: r.x, y: yk + 0.7, z: r.z });
    }
    if (r.tur === 'kart') {
      o.kutular.push({ x: r.x, y: 0.32 + r.seviye * 0.18, z: r.z - 0.17, sx: 0.24, sy: 0.14, sz: 0.02, renk: guvenliRenk(r.renk, RENK.kanatVarsayilan) });
    }
  }

  // Gerçek (dolu) koltukların masa dağınıklığı, genel odaların panosu ve ikinci köşe bitkisi.
  masaDekoru(o, y);
  koridorBitkileri(o, y);

  // Bekleme Salonu: grup ortasında sehpa ve ayaklı lamba; köşelerde bitkiler.
  y.yanBina.kanepeGruplari.forEach((g, i) => {
    const cx = (g.sinir.x0 + g.sinir.x1) / 2;
    const cz = (g.sinir.z0 + g.sinir.z1) / 2;
    o.kutular.push({ x: cx, y: 0.2, z: cz + 0.2, sx: 0.9, sy: 0.4, sz: 0.6, renk: RENK.sehpa }, { x: cx + 0.2, y: 0.44, z: cz + 0.2, sx: 0.08, sy: 0.08, sz: 0.08, renk: '#f4f1ea' });
    lamba(o, g.sinir.x1 - 0.2, g.sinir.z0 + 0.25, 1.5, i === 0);
  });
  const salon = y.yanBina.bolgeler.find((b) => b.id === 'salon');
  if (salon) o.bitkiler.push({ x: salon.sinir.x1 - 0.5, y: 0, z: salon.sinir.z1 - 0.5 });
  kahveKosesi(o, y);
  salonDekorOrnekleri(o, y);

  // Arşiv rafları (ünite = 4 raf × 5 kutu) ve uzak proje kartlıkları.
  for (const u of y.yanBina.rafUniteleri) {
    const s = u.sinir;
    const cx = (s.x0 + s.x1) / 2;
    const w = s.x1 - s.x0;
    for (let kat = 0; kat < 4; kat++) o.kutular.push({ x: cx, y: 0.1 + kat * 0.45, z: s.z0 + 0.25, sx: w, sy: 0.03, sz: 0.48, renk: RENK.raf });
    for (const x of [s.x0, s.x1]) o.kutular.push({ x, y: 0.95, z: s.z0 + 0.25, sx: 0.04, sy: 1.9, sz: 0.48, renk: RENK.raf });
  }
  for (const u of y.yanBina.kartliklar) {
    const s = u.sinir;
    o.kutular.push({ x: (s.x0 + s.x1) / 2, y: 0.45, z: s.z0 + 0.15, sx: s.x1 - s.x0, sy: 0.9, sz: 0.3, renk: RENK.raf });
  }

  // Kurum tabelaları (ofis tabelası dokulu ayrı nesnedir) ve Kişisel kanadın nötr nesneleri (takvim, pano, posta kutusu, zil).
  for (const t of y.tabelalar) {
    const kanat = y.kanatlar.find((k) => k.id === t.kanatId);
    o.kutular.push({ x: t.x + 0.5, y: 0.55, z: t.z, sx: 0.05, sy: 1.1, sz: 0.05, renk: RENK.cerceve });
    if (t.tur === 'kurum') o.kutular.push({ x: t.x + 0.5, y: 1.35, z: t.z, sx: 0.9, sy: 0.55, sz: 0.06, renk: guvenliRenk(kanat?.renk, RENK.kanatVarsayilan) });
  }
  // Patron süitinde (kişisel kanat patron odasıyla aynı ayak izinde) bu nesneler patron camının dibine düşer: çizilmez.
  const suit = new Set(y.odalar.filter((r) => r.patron).map((r) => r.kanatId));
  for (const k of y.kanatlar) {
    if (suit.has(k.id)) continue;
    for (const n of k.nesneler) {
      const boyut = n.tur === 'posta-kutusu' ? { sx: 0.35, sy: 0.45, sz: 0.3, y: 0.95 } : n.tur === 'zil' ? { sx: 0.18, sy: 0.18, sz: 0.1, y: 1.5 } : { sx: 0.6, sy: 0.5, sz: 0.04, y: 1.45 };
      const renk = n.tur === 'takvim' ? '#f4f1ea' : n.tur === 'pano' ? '#c9a56b' : n.tur === 'zil' ? '#e3b341' : '#4c6a8a';
      o.kutular.push({ x: n.x, z: n.z, ...boyut, renk });
    }
  }
  // Girişteki ziyaretçi terminalleri (M7): ayak, taban, tabla ve laptop; ekran rengi ziyaretçinin durumundan.
  for (const z of ziyaretciYerleri(y)) {
    const t = z.terminal;
    const ayak = TERMINAL_YUKSEKLIK - 0.03;
    o.kutular.push(
      { x: t.x, y: ayak / 2, z: t.z, sx: 0.07, sy: ayak, sz: 0.07, renk: RENK.cerceve },
      { x: t.x, y: 0.02, z: t.z, sx: 0.36, sy: 0.04, sz: 0.36, renk: RENK.cerceve },
      { x: t.x, y: TERMINAL_YUKSEKLIK - 0.015, z: t.z, sx: 0.46, sy: 0.03, sz: 0.36, renk: RENK.masa },
    );
    const l = { x: t.x, y: TERMINAL_YUKSEKLIK, z: t.z, ry: z.yon };
    o.laptopIndeksi.set(z.id, o.laptoplar.length);
    o.laptoplar.push(l);
    o.laptopEkranlari.push({ ...l, renk: 0x2c3846 });
  }
  return o;
}
