// Uygulama ve Cep simgelerini Meanval sembolünden üretir; yalnız macOS araçları (sips, iconutil), bağımlılık yok.
// Kullanım: node apps/desktop/scripts/simgeUret.mjs [kaynak.png]
// Kaynak verilmezse varsayılan build/meanval-sembol.png kullanılır.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const masaustu = fileURLToPath(new URL('..', import.meta.url));
const build = join(masaustu, 'build');
const cep = join(masaustu, '..', 'cep', 'public');
const sembol = join(build, 'meanval-sembol.png');
const VARSAYILAN_KAYNAK = sembol;
const ZEMIN = '#ECFDF5';

// src/renderer/tasarim/MeanvalLogosu.tsx ile aynı geometri.
const PARCALAR = [
  ['#10B981', '212,548 488,373 975,686 1458,373 1735,548 975,1048'],
  ['#047857', '1458,373 1735,548 1215,885'],
  ['#10B981', '192,628 522,830 522,1360 192,1565'],
  ['#047857', '522,835 522,1360 194,1565'],
  ['#10B981', '585,883 975,1115 975,1425 585,1175'],
  ['#047857', '975,1115 1360,883 1360,1175 975,1425'],
  ['#064E3B', '1425,830 1755,628 1755,1565 1425,1360'],
];

const kaynak = process.argv[2] ?? VARSAYILAN_KAYNAK;
if (existsSync(kaynak)) {
  if (resolve(kaynak) !== resolve(sembol)) copyFileSync(kaynak, sembol);
  chmodSync(sembol, 0o644);
} else if (!existsSync(sembol)) throw new Error(`Kaynak PNG yok: ${kaynak}`);

const sips = (...a) => execFileSync('sips', a, { stdio: 'ignore' });
const gecici = mkdtempSync(join(tmpdir(), 'simge-'));
try {
  // Vektör simge (Cep favicon ve .c-marka): yuvarlak kare zemin + sembol.
  const vektor = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">',
    `<rect x="100" y="100" width="824" height="824" rx="185" fill="${ZEMIN}"/>`,
    '<g transform="translate(140 228) scale(0.468)"><g transform="translate(-180 -360)">',
    ...PARCALAR.map(([renk, n]) => `<polygon fill="${renk}" points="${n}"/>`),
    '</g></g>',
    '</svg>',
    '',
  ].join('\n');
  writeFileSync(join(build, 'simge.svg'), vektor);
  writeFileSync(join(cep, 'simge.svg'), vektor);

  // Raster simgeler gerçek PNG'den: küçültülüp SVG'ye gömülür, sips ile çizilir.
  const kucuk = join(gecici, 'sembol-1024.png');
  sips('-Z', '1024', sembol, '--out', kucuk);
  const veri = `data:image/png;base64,${readFileSync(kucuk).toString('base64')}`;
  const ciz = (ad, zemin, kenar) => {
    const svg = join(gecici, `${ad}.svg`);
    const ic = 1024 - 2 * kenar;
    writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${zemin}`
      + `<image x="${kenar}" y="${kenar}" width="${ic}" height="${ic}" href="${veri}"/></svg>`);
    const png = join(gecici, `${ad}.png`);
    sips('-s', 'format', 'png', svg, '--out', png);
    return png;
  };
  const kare = ciz('kare', `<rect x="100" y="100" width="824" height="824" rx="185" fill="${ZEMIN}"/>`, 140);
  // Maskeli: tam zemin, sembol %80 güvenli dairenin içinde.
  const maskeli = ciz('maskeli', `<rect width="1024" height="1024" fill="${ZEMIN}"/>`, 230);

  const iconset = join(gecici, 'simge.iconset');
  mkdirSync(iconset);
  for (const n of [16, 32, 128, 256, 512]) {
    sips('-z', String(n), String(n), kare, '--out', join(iconset, `icon_${n}x${n}.png`));
    sips('-z', String(n * 2), String(n * 2), kare, '--out', join(iconset, `icon_${n}x${n}@2x.png`));
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(build, 'icon.icns')], { stdio: 'inherit' });

  sips('-z', '192', '192', kare, '--out', join(cep, 'simge-192.png'));
  sips('-z', '512', '512', kare, '--out', join(cep, 'simge-512.png'));
  sips('-z', '512', '512', maskeli, '--out', join(cep, 'simge-maskeli-512.png'));
} finally {
  rmSync(gecici, { recursive: true, force: true });
}
