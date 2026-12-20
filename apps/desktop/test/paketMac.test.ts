import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let kok: string;
let kaynaklar: string;
const betik = new URL('../scripts/paketMac.mjs', import.meta.url);

beforeEach(() => {
  kok = mkdtempSync(join(tmpdir(), 'ofis-paket-mac-test-'));
  kaynaklar = join(kok, 'MeanvalOfis.app', 'Contents', 'Resources');
  mkdirSync(join(kaynaklar, 'host'), { recursive: true });
  // Gömülü terminal kapısı: paketlenmiş node-pty spawn-helper'ı çalıştırılabilir olmalı.
  const pty = join(kaynaklar, 'host', 'node_modules', 'node-pty', 'prebuilds', 'darwin-arm64');
  mkdirSync(pty, { recursive: true });
  writeFileSync(join(pty, 'spawn-helper'), '#!/bin/sh\n', { mode: 0o755 });
});
afterEach(() => rmSync(kok, { force: true, recursive: true }));

function paketle(swift: string, swiftc = `echo 'sahte swiftc hatası' >&2; exit 1`) {
  writeFileSync(join(kok, 'swift'), `#!/bin/sh\n${swift}\n`, { mode: 0o755 });
  writeFileSync(join(kok, 'swiftc'), `#!/bin/sh\n${swiftc}\n`, { mode: 0o755 });
  const kod = `
    const [, betik, appOutDir] = process.argv;
    const { default: paketMac } = await import(betik);
    await paketMac({ electronPlatformName: 'darwin', appOutDir, packager: { appInfo: { productFilename: 'MeanvalOfis' } } });
  `;
  return spawnSync(process.execPath, ['--input-type=module', '-e', kod, betik.href, kok], {
    env: { ...process.env, PATH: `${kok}:/usr/bin:/bin` }, encoding: 'utf8', timeout: 5_000,
  });
}

it('Swift release çıktısını Resources/ofis-mac olarak ve hostun açabileceği bağla paketler', () => {
  const sonuc = paketle(`
    [ "$1 $2 $3 $4 $5 $6" = 'build -c release --arch arm64 --scratch-path' ] || exit 2
    [ -f Package.swift ] || exit 3
    if [ "$8" = '--show-bin-path' ]; then
      printf '%s\\n' "$7"
    else
      printf 'sahte release ikilisi' > "$7/ofis-mac"
    fi
  `);
  expect(sonuc.status, sonuc.stderr).toBe(0);
  expect(sonuc.stderr).toBe('');
  const ikili = join(kaynaklar, 'ofis-mac');
  const bag = join(kaynaklar, 'host', 'ofis-mac');
  expect(readlinkSync(bag)).toBe('../ofis-mac');
  expect(readFileSync(bag, 'utf8')).toBe('sahte release ikilisi');
  expect(() => accessSync(ikili, constants.X_OK)).not.toThrow();
});

it('Swift derlenemezse uyarır ve yarım yardımcı bırakmadan paketlemeyi sürdürür', () => {
  const sonuc = paketle(`echo 'sahte Command Line Tools hatası' >&2; exit 1`);
  expect(sonuc.status, sonuc.stderr).toBe(0);
  expect(sonuc.stderr).toContain('ofis-mac derlenemedi. Paketleme takvim yardımcısı olmadan sürüyor.');
  expect(sonuc.stderr).toContain('sahte Command Line Tools hatası');
  expect(sonuc.stderr).toContain('sahte swiftc hatası');
  expect(existsSync(join(kaynaklar, 'ofis-mac'))).toBe(false);
  expect(existsSync(join(kaynaklar, 'host', 'ofis-mac'))).toBe(false);
});

it('swift build bozuksa tek dosya swiftc yedeğiyle derler ve Info.plist gömülür', () => {
  const sonuc = paketle(`echo 'PackageDescription bağlama hatası' >&2; exit 1`, `
    cikti=''; plist=''; onceki=''
    for a in "$@"; do
      [ "$onceki" = '-o' ] && cikti="$a"
      case "$a" in *Info.plist) plist="$a";; esac
      onceki="$a"
    done
    [ -n "$plist" ] || exit 4
    case "$*" in *Sources/ofis-mac/main.swift*) ;; *) exit 5;; esac
    printf 'swiftc ikilisi' > "$cikti"
  `);
  expect(sonuc.status, sonuc.stderr).toBe(0);
  expect(sonuc.stderr).toContain('swift build başarısız; ofis-mac swiftc ile derlendi.');
  expect(readFileSync(join(kaynaklar, 'host', 'ofis-mac'), 'utf8')).toBe('swiftc ikilisi');
});
