// İlkel geometriden prosedürel mobilya ve karakter parçaları (plan §12.3-§12.4). Varlık dosyası yok.
import {
  BoxGeometry, CapsuleGeometry, CircleGeometry, CylinderGeometry, IcosahedronGeometry, PlaneGeometry, SphereGeometry,
} from 'three';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function birlestir(parcalar: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parcalar, false);
  for (const p of parcalar) p.dispose();
  if (g === null) throw new Error('Geometri birleştirilemedi');
  return g;
}

function kutu(w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  if (rx !== 0) g.rotateX(rx);
  return g.translate(x, y, z);
}

/** Birim kutu (merkez orijinde): masa, raf, tabela, sehpa ... örnek ölçeğiyle boyutlanır. */
export const birimKutu = (): BufferGeometry => new BoxGeometry(1, 1, 1);

/** Yatay birim düzlem (zemin, bant). */
export function yatayDuzlem(): BufferGeometry {
  return new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
}

/** Ofis koltuğu: oturak, sırt, ayak ve taban; yüzü +z. */
export function koltukGeo(): BufferGeometry {
  return birlestir([
    kutu(0.48, 0.07, 0.46, 0, 0.42, 0),
    kutu(0.46, 0.5, 0.06, 0, 0.72, -0.24),
    new CylinderGeometry(0.035, 0.035, 0.38, 6).translate(0, 0.2, 0),
    new CylinderGeometry(0.24, 0.24, 0.04, 8).translate(0, 0.02, 0),
  ]);
}

/** Tek kişilik kanepe modülü: oturak, sırt ve iki kol; yüzü +z. */
export function kanepeGeo(): BufferGeometry {
  return birlestir([
    kutu(0.9, 0.38, 0.8, 0, 0.19, 0),
    kutu(0.9, 0.42, 0.18, 0, 0.55, -0.31),
    kutu(0.14, 0.55, 0.8, -0.45, 0.27, 0),
    kutu(0.14, 0.55, 0.8, 0.45, 0.27, 0),
  ]);
}

/** Laptop gövdesi (taban + kapak); ekran ayrı düzlem. Orijin masa yüzeyi. */
export function laptopGeo(): BufferGeometry {
  return birlestir([
    kutu(0.34, 0.02, 0.24, 0, 0.01, 0),
    kutu(0.34, 0.23, 0.015, 0, 0.13, 0.12, 0.25),
  ]);
}

/** Laptop ekranı: kapağın kullanıcıya bakan yüzü (−z yönüne bakar). */
export function laptopEkranGeo(): BufferGeometry {
  return new PlaneGeometry(0.3, 0.19).rotateY(Math.PI).rotateX(0.25).translate(0, 0.13, 0.105);
}

export function monitorGeo(): BufferGeometry {
  return birlestir([
    kutu(0.2, 0.015, 0.16, 0, 0.008, 0),
    kutu(0.04, 0.22, 0.04, 0, 0.12, 0.02),
    kutu(0.56, 0.34, 0.03, 0, 0.39, 0.02),
  ]);
}

export function monitorEkranGeo(): BufferGeometry {
  return new PlaneGeometry(0.52, 0.3).rotateY(Math.PI).translate(0, 0.39, 0.0);
}

export function saksiGeo(): BufferGeometry {
  return new CylinderGeometry(0.18, 0.13, 0.36, 10).translate(0, 0.18, 0);
}

export function yaprakGeo(): BufferGeometry {
  return new IcosahedronGeometry(0.42, 1).scale(1, 1.35, 1).translate(0, 0.85, 0);
}

// --- Karakter parçaları (orijin eklem noktası) ---

// Karakter başına tekrarlanan geometri yalın tutulur: 100 aktif projede ~140 karakter ≤ 150 bin üçgen (bulgu 11).
// Kalabalık ofiste (bulgu P2-9) yuvarlak parçalar daha az dilimle kurulur.
export type KarakterAyrintisi = 'tam' | 'az';

/** Yuvarlak parçaların dilim sayısı: tam 12, az 8. */
const dilim = (a: KarakterAyrintisi): number => (a === 'tam' ? 12 : 8);

/** Gövde: kalçadan yukarı kapsül (tam 140 üçgen). */
export function govdeGeo(a: KarakterAyrintisi = 'tam'): BufferGeometry {
  return a === 'tam' ? new CapsuleGeometry(0.17, 0.3, 3, 10).translate(0, 0.32, 0) : new CapsuleGeometry(0.17, 0.3, 2, 8).translate(0, 0.32, 0);
}

/** Baş: saç kubbeleriyle aynı dilim (tam 192 üçgen). */
export function basGeo(a: KarakterAyrintisi = 'tam'): BufferGeometry {
  return a === 'tam' ? new SphereGeometry(0.15, 12, 9) : new SphereGeometry(0.15, 8, 6);
}

/** Uzuv: eklemden aşağı sarkan kutu (kol, uyluk, baldır). */
export function uzuvGeo(kalinlik: number, boy: number): BufferGeometry {
  return new BoxGeometry(kalinlik, boy, kalinlik).translate(0, -boy / 2, 0);
}

/** Dört saç varyantı: kısa, topuz, düz kesim, uzun. */
export function sacGeo(varyant: number, a: KarakterAyrintisi = 'tam'): BufferGeometry {
  const d = dilim(a);
  switch (varyant) {
    case 0:
      return new SphereGeometry(0.158, d, 6, 0, Math.PI * 2, 0, Math.PI * 0.45).translate(0, 0.01, -0.01);
    case 1:
      return birlestir([
        new SphereGeometry(0.158, d, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).translate(0, 0.0, -0.01),
        new SphereGeometry(0.07, 8, 6).translate(0, 0.12, -0.12),
      ]);
    case 2:
      return kutu(0.3, 0.08, 0.3, 0, 0.13, -0.01);
    default:
      return new SphereGeometry(0.165, d, 8, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(1, 1.05, 1.1).translate(0, -0.01, -0.03);
  }
}

/** İki şapka: kasket ve bere. */
export function sapkaGeo(varyant: number, a: KarakterAyrintisi = 'tam'): BufferGeometry {
  const d = dilim(a);
  if (varyant === 0) {
    return birlestir([
      new CylinderGeometry(0.155, 0.16, 0.1, d).translate(0, 0.1, 0),
      kutu(0.22, 0.015, 0.12, 0, 0.06, 0.16),
    ]);
  }
  return new SphereGeometry(0.17, d, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(1, 1.2, 1).translate(0, 0.02, 0);
}

/** Genel müdürün siyah güneş gözlüğü (tek ek mesh). */
export function gozlukGeo(): BufferGeometry {
  return birlestir([kutu(0.11, 0.05, 0.02, -0.06, 0.02, 0.14), kutu(0.11, 0.05, 0.02, 0.06, 0.02, 0.14)]);
}

/** Yürüyen ve oturan karakterin altındaki blob gölge. */
export function blobGeo(): BufferGeometry {
  return new CircleGeometry(0.34, 14).rotateX(-Math.PI / 2);
}
