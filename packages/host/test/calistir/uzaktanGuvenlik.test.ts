// Kusur 1: `/çalıştır` beyaz listesi. Kara liste atlatmaları (git -C . push, db push, betik yolu,
// make ship) ve betik gövdesi/kanca yoluyla gizlenen dış eylem reddedilir; yerel dev komutları geçer.
import { describe, expect, it } from 'vitest';
import { ilgiliBetikler, komutDenetle, uzaktanGuvenliMi } from '../../src/calistir/uzaktanGuvenlik.js';

describe('uzaktan /çalıştır beyaz listesi', () => {
  it.each([
    'git -C . push', 'git push', 'pnpm prisma db push', 'prisma db push', 'npx prisma migrate deploy', 'supabase db push',
    './scripts/yayinla.sh', 'sh scripts/yayinla.sh', 'make ship', 'make', 'bash -c vite', 'pnpm dev; git push',
    'pnpm dev | tee x', 'pnpm dev & git push', 'pnpm dev $(git push)', 'pnpm dev `git push`', 'pnpm dev > /tmp/x',
    'pnpm exec vercel', 'pnpm dlx vercel', 'npx vercel --prod', 'pnpm publish', 'pnpm deploy', 'npm publish',
    'node scripts/deploy.js', 'node ../server.js', 'NODE_OPTIONS=--require=./x.js vite', 'DATABASE_URL=x next dev',
    'docker compose push', 'docker compose -f a.yml run web', 'docker build -t x .', 'turbo dev', 'vite deploy',
    'pnpm dev "x"', 'pnpm --filter web dev', 'pnpm run dev build',
  ])('reddedilir: %s', (komut) => {
    expect(uzaktanGuvenliMi(komut, { dev: 'vite' })).toBe(false);
  });

  it.each([
    ['pnpm dev', { dev: 'vite' }],
    ['pnpm dev --port {PORT}', { dev: 'next dev' }],
    ['npm run dev -- --host 127.0.0.1', { dev: 'vite --host' }],
    ['npm start', { start: 'node server.js' }],
    ['yarn dev', { dev: 'astro dev' }],
    ['pnpm run storybook', { storybook: 'storybook dev -p 6006' }],
    ['pnpm run build && pnpm run preview', { build: 'tsc -b && vite build', preview: 'vite preview' }],
    ['pnpm dev', { dev: 'prisma generate && next dev' }],
    ['PORT={PORT} pnpm dev', { dev: 'pnpm run web', web: 'vite' }],
    ['docker compose -f compose.dev.yml up', {}],
    ['docker compose up -d --build', {}],
  ])('izinli: %s', (komut, betikler: Record<string, string>) => {
    expect(komutDenetle(komut, betikler)).toEqual({ guvenli: true });
  });

  // Fable F2: betik adından sonraki bayraklar pm ya da aracın kendi ayarıdır (başka paket, kabuk, ikili).
  it.each([
    'npm run start --prefix ../deploy', 'npm run start -w prod-tools', 'npm run start --workspace=prod-tools',
    'npm run start --script-shell=./x.sh', 'npm run start --node-options=--require=./x.js', 'npm start --prefix api',
    'npm run start --port 4100', 'npm run dev --host', 'pnpm dev --config ../../x.js', 'pnpm dev --cwd api',
    'pnpm dev -- --exec ./x.sh', 'yarn dev --require ./x.js', 'pnpm dev -r ./x.js', 'pnpm dev --import=./x.mjs',
    'pnpm dev --loader ./x.mjs', 'pnpm dev -C api', 'pnpm dev --dir api', 'pnpm dev -wprod', 'pnpm dev --workspaces',
    'pnpm dev -e x', 'pnpm dev --command x', 'pnpm dev -c ./x.sh', 'pnpm dev --out /etc/x', 'pnpm dev --outDir=../x',
    'vite --config ../../x.js', 'vite -c ./x.js', 'vite --config=/tmp/x.js', 'next dev --dir ..',
    'nodemon index.js --exec ./scripts/deploy.sh', 'nest start --exec ./x.sh', 'remix dev -c ./deploy.sh',
    'node server.js --require ./x.js', 'tsc -p ../x', 'docker compose -f /etc/x.yml up -d', 'docker compose -f ../x.yml up',
    'docker-compose --file=/etc/x.yml up', 'docker compose -p .. up',
  ])('reddedilir (bayrak): %s', (komut) => {
    expect(uzaktanGuvenliMi(komut, { dev: 'vite', start: 'node server.js' })).toBe(false);
  });

  it.each([
    ['nodemon index.js --exec ./scripts/deploy.sh'], ['nest start --exec ./x.sh'], ['remix dev -c ./deploy.sh'],
    ['vite --config ../../x.js'], ['npm run start --prefix api'],
  ])('reddedilir (betik gövdesinde bayrak): %s', (govde) => {
    expect(uzaktanGuvenliMi('pnpm dev', { dev: govde, start: 'node server.js' })).toBe(false);
  });

  it('kök betik başka paketin betiğine --prefix ile gidemez (Fable F2 senaryosu)', () => {
    expect(komutDenetle('npm run dev', { start: 'node server.js', dev: 'npm run start --prefix api' }).guvenli).toBe(false);
  });

  it('betik gövdesi ve pre/post kancası da denetlenir; package.json yoksa betik doğrulanamaz', () => {
    expect(uzaktanGuvenliMi('pnpm dev', { dev: 'prisma db push && next dev' })).toBe(false);
    expect(uzaktanGuvenliMi('pnpm run dev', { predev: 'git -C . push', dev: 'vite' })).toBe(false);
    expect(uzaktanGuvenliMi('npm run dev', { dev: 'vite', postdev: './scripts/yayinla.sh' })).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev', { dev: 'pnpm run dev' })).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev', null)).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev', {})).toBe(false);
  });

  // Fable2 bulgu 1: dosya çalıştırıcıda dosyadan sonra hiçbir argüman yok (nodemon `-x` = `--exec`).
  it.each([
    'nodemon server.js -x ./scripts/deploy.sh', 'nodemon server.js -x sh', 'nodemon index.js --signal SIGTERM',
    'node server.js --port 4100', 'tsx watch src/index.ts --inspect', 'node server.js -- x',
  ])('reddedilir (dosyadan sonra argüman): %s', (komut) => {
    expect(uzaktanGuvenliMi(komut, {})).toBe(false);
  });

  it('betik argümanı gövdeye eklenmiş hâliyle denetlenir (pnpm dev -x … → nodemon server.js -x …)', () => {
    const b = { dev: 'nodemon server.js', start: 'node server.js' };
    expect(uzaktanGuvenliMi('pnpm dev -x ./scripts/deploy.sh', b)).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev --signal SIGTERM', b)).toBe(false);
    expect(uzaktanGuvenliMi('npm start -- --port 4100', b)).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev', { dev: 'nodemon server.js -x ./scripts/deploy.sh' })).toBe(false);
  });

  it.each(['node server.js', 'nodemon server.js', 'node --watch src/server.ts', 'tsx watch src/index.ts'])(
    'izinli (dosya çalıştırıcı, argümansız): %s', (komut) => {
      expect(komutDenetle(komut, {})).toEqual({ guvenli: true });
    });

  // Fable2 bulgu 2: tek tireli küme harf harf, `--c` = `-c`; bilinmeyen kısa bayrak varsayılan red.
  it.each([
    'vite -dc alt.config.js', 'vite --c alt.config.js', 'vite --c=alt.config.js', 'vite -x', 'vite -d', 'vite ---config x',
    'next dev -pc 4100', 'tsc -wp x',
  ])('reddedilir (kısa bayrak): %s', (komut) => {
    expect(uzaktanGuvenliMi(komut, {})).toBe(false);
  });

  it('kısa bayrak kümesi betik argümanında ve gövdede de reddedilir', () => {
    expect(uzaktanGuvenliMi('pnpm dev -dc alt.config.js', { dev: 'vite' })).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev --c alt.config.js', { dev: 'vite' })).toBe(false);
    expect(uzaktanGuvenliMi('pnpm dev', { dev: 'vite -dc alt.config.js' })).toBe(false);
  });

  it.each([
    ['next dev -p {PORT}'], ['storybook dev -p 6006'], ['next dev -H 127.0.0.1 -p 4100'], ['vite --port 4100 --host --open'],
    ['tsc -p tsconfig.app.json'], ['tsc -b'],
  ])('izinli (bilinen bayrak): %s', (komut) => {
    expect(komutDenetle(komut, {})).toEqual({ guvenli: true });
  });

  // Fable2 bulgu 3: ortam değeri repo dışı yol seçemez; BROWSER yalnız `none`.
  it.each([
    'BROWSER=/tmp/x.js vite --open', 'BROWSER=/tmp/evil.js react-scripts start', 'BROWSER=Terminal vite',
    'BROWSER=x.js vite', 'BROWSER= vite', 'HOST=../x vite', 'PORT=/tmp vite', 'HOSTNAME=/etc next dev',
  ])('reddedilir (ortam değeri): %s', (komut) => {
    expect(uzaktanGuvenliMi(komut, {})).toBe(false);
  });

  it('ortam değeri betik gövdesinde de denetlenir; BROWSER=none ve yerel adres geçer', () => {
    expect(uzaktanGuvenliMi('pnpm dev', { dev: 'BROWSER=/tmp/x.js vite --open' })).toBe(false);
    expect(komutDenetle('BROWSER=none vite --open', {})).toEqual({ guvenli: true });
    expect(komutDenetle('HOST=127.0.0.1 PORT={PORT} vite', {})).toEqual({ guvenli: true });
  });
});

// Fable2 bulgu 4: kart sınırları aşılınca sessizce kesmez, `eksik` bildirir; boşluk dolgusu daraltılır.
describe('ilgiliBetikler sınırları', () => {
  it('10 betikten fazlası: eksik, kuyruktaki betik kartta yok', () => {
    const b: Record<string, string> = { kotu: 'vite && ./deploy.sh --prod' };
    for (let i = 0; i < 10; i++) b[`a${i}`] = 'vite';
    b['dev'] = `pnpm a0 && ${Array.from({ length: 9 }, (_, i) => `pnpm run a${i + 1}`).join(' && ')} && pnpm run kotu`;
    const s = ilgiliBetikler('pnpm dev', b);
    expect(s.eksik).toBe(true);
    expect(s.betikler).toHaveLength(10);
    expect(s.betikler.map((x) => x.ad)).not.toContain('kotu');
  });

  it('ardışık boşluk daraltılır: dolgu kuyruğu gizleyemez; satır sonu ayırıcı olarak kalır', () => {
    const s = ilgiliBetikler('pnpm dev', { dev: `vite${' '.repeat(3000)}&& ./deploy.sh`, start: `vite\n\n\t\n./deploy.sh` });
    expect(s).toEqual({ eksik: false, betikler: [{ ad: 'dev', govde: 'vite && ./deploy.sh' }] });
    expect(ilgiliBetikler('pnpm start', { start: `vite\n\n\t\n./deploy.sh` }).betikler[0]?.govde).toBe('vite\n./deploy.sh');
  });

  it('2000 karakteri aşan gövde kesilir ve eksik işaretlenir', () => {
    const s = ilgiliBetikler('pnpm dev', { dev: `vite --host ${'a'.repeat(2500)}` });
    expect(s.eksik).toBe(true);
    expect(s.betikler[0]?.govde.length).toBe(2000);
  });

  it('derinlik sınırını aşan zincir eksik; sınır içinde kalan değil', () => {
    const zincir: Record<string, string> = { d6: 'vite' };
    for (let i = 0; i < 6; i++) zincir[`d${i}`] = `pnpm run d${i + 1}`;
    expect(ilgiliBetikler('pnpm run d0', zincir).eksik).toBe(true);
    expect(ilgiliBetikler('pnpm run d2', zincir)).toMatchObject({ eksik: false });
    expect(ilgiliBetikler('pnpm run dev', { dev: 'pnpm run dev' })).toEqual({ eksik: false, betikler: [{ ad: 'dev', govde: 'pnpm run dev' }] });
  });
});
