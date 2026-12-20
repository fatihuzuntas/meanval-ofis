// Sahne sabitleri ve performans bütçesi (plan §12.3, §12.9). Three'siz; testler de kullanır.

/** Plan §12.9 ve M4 kabul 3. */
export const BUTCE = {
  cizim: 80,
  ucgen: 150_000,
  domEtiket: 40,
  p95Ms: 16.7,
} as const;

/** Odaktayken boşta nefes tiki (plan §12.9: ≤ 6 fps; ayarla 0). */
export const NEFES_FPS = 6;
/** DPR üst sınırı ve büyük pencerede düşülen değer. */
export const DPR_UST = 2;
export const DPR_BUYUK_PENCERE = 1.5;
/** Bu kadar pikselin (CSS) üstü "büyük pencere" sayılır. */
export const BUYUK_PENCERE_PIKSEL = 2560 * 1440;

export const KAMERA_FOV = 30;
export const KUTUP_MIN = (20 * Math.PI) / 180;
export const KUTUP_MAX = (65 * Math.PI) / 180;

// Ölçüler (m).
export const DIS_DUVAR_YUKSEKLIK = 1.1;
export const DUVAR_KALINLIK = 0.15;
export const CAM_YUKSEKLIK = 2.2;
export const CAM_KALINLIK = 0.05;
export const CERCEVE_KALINLIK = 0.06;
export const MASA_YUKSEKLIK = 0.74;
export const OTURMA_YUKSEKLIK = 0.46;
/** Dış duvar pencereleri (plan §12.3: kuzey ve güney duvarında 2,4 m aralık). */
export const PENCERE = { aralik: 2.4, genislik: 1.4, alt: 0.9, ust: 2.1, tamBoy: 2.6 } as const;

// Renkler (plan §12.3).
export const RENK = {
  disZemin: '#8d9196',
  parke: '#b4834f',
  hali: '#c9ccd1',
  duvar: '#ece8e1',
  cerceve: '#1e232a',
  cam: '#bcd7e6',
  masa: '#c7a27a',
  koltuk: '#3b4048',
  kanepe: '#6f7f8f',
  sehpa: '#9a7a58',
  laptop: '#2b2f36',
  monitor: '#202328',
  raf: '#7b6650',
  tabela: '#f4f1ea',
  kahve: '#5b4636',
  saksi: '#a8643f',
  yaprak: '#3f8f4f',
  kanatVarsayilan: '#8a8f98',
  gmTakim: '#2d3035',
  gozluk: '#0b0c0e',
  blob: '#000000',
  ledKapali: '#2a2d33',
  ledAcik: '#3ddc84',
  isikIzi: '#7fe3ff',
  gmHali: '#3a3f47',
  arsivZemin: '#7c7f86',
  salonHali: '#b7a58c',
  podCerceve: '#f2994a',
  kitap: '#8c5a3c',
  lamba: '#ffe3a8',
  lambaKapali: '#d9d4c8',
} as const;
