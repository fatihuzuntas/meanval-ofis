#!/usr/bin/env node
// Showcase ofis servis ucu token'ı: açık sırrı üretir, ekrana basmadan Keychain'e yazar
// (`security -i` stdin; argv'de görünmez) ve yalnız sunucuya girecek OFFICE_TOKENS kaydını basar.
//   node tools/showcase-token.mjs okuma   → ofis.showcase.okuma, finance:read
//   node tools/showcase-token.mjs yazma   → ofis.showcase.yazma, intake:write
//   node tools/showcase-token.mjs defter  → ofis.showcase.defter, ledger:read (müşteri yansıması tam kesiti)
//   node tools/showcase-token.mjs defterYazma → ofis.showcase.defterYazma, ledger:write (onaylı kart yazımı)
//   --gelistirme                          → geliştirme host'unun okuduğu ofis.dev.showcase.* kaydına yazar
//                                            (üretim anahtarına dokunmaz)
// Basılan JSON kaydı sır değildir (yalnız SHA-256 özeti); Coolify `OFFICE_TOKENS` dizisine girer.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const TURLER = {
  okuma: { servis: 'ofis.showcase.okuma', scope: 'finance:read' },
  yazma: { servis: 'ofis.showcase.yazma', scope: 'intake:write' },
  defter: { servis: 'ofis.showcase.defter', scope: 'ledger:read' },
  defterYazma: { servis: 'ofis.showcase.defterYazma', scope: 'ledger:write' },
};
const argumanlar = process.argv.slice(2);
const gelistirme = argumanlar.includes('--gelistirme');
const digerleri = argumanlar.filter((a) => a !== '--gelistirme');
const tur = digerleri[0];
const secim = digerleri.length === 1 ? TURLER[tur] : undefined;
if (secim === undefined) {
  console.error('Kullanım: node tools/showcase-token.mjs <okuma|yazma|defter|defterYazma> [--gelistirme]');
  process.exit(1);
}
const servis = gelistirme ? secim.servis.replace(/^ofis\./, 'ofis.dev.') : secim.servis;
const ay = new Date().toISOString().slice(0, 7);
const id = `ofis-${gelistirme ? 'dev-' : ''}${tur}-${ay}`;
const sir = randomBytes(32).toString('base64url');
const sonuc = spawnSync('/usr/bin/security', ['-i'], {
  input: `add-generic-password -U -s ${servis} -a ofis -w ${sir}\n`, encoding: 'utf8',
});
if (sonuc.status !== 0) {
  console.error('Keychain yazılamadı.');
  process.exit(1);
}
const dogrula = spawnSync('/usr/bin/security', ['find-generic-password', '-s', servis, '-a', 'ofis', '-w'], { encoding: 'utf8' });
if (dogrula.status !== 0 || dogrula.stdout.trim() !== sir) {
  console.error('Keychain kaydı doğrulanamadı.');
  process.exit(1);
}
const sha256 = createHash('sha256').update(sir, 'utf8').digest('hex');
console.log(JSON.stringify({ id, scope: secim.scope, sha256 }));
