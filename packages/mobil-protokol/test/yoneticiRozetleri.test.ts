// Yönetici risk rozetleri (protokol tek kaynağı): yorumlayıcı, ön ek ataması, boru hattı, yol ve güven çapası kuralları.
import { describe, expect, it } from 'vitest';
import { yoneticiRozetleri, type YoneticiRozeti } from '../src/index.js';

const tablo: ReadonlyArray<[string, readonly YoneticiRozeti[]]> = [
  ['id -u', []],
  ['/usr/bin/id -u', []],
  ['/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate', []],
  ['xcode-select -s /Library/Developer/CommandLineTools', []],
  ['echo "a | sh" > /dev/null', []],
  // kullanıcıya ait yürütülebilir
  ['./kur.sh --hizli', ['kullanici_yurutulebilir']],
  ['scripts/onar.sh', ['kullanici_yurutulebilir']],
  ['/Users/ornek/bin/arac', ['kullanici_yurutulebilir']],
  ['/opt/homebrew/bin/brew services list', ['kullanici_yurutulebilir']],
  ['/usr/local/bin/arac', ['kullanici_yurutulebilir']],
  ['/tmp/x', ['kullanici_yurutulebilir']],
  ['/usr/bin/../../tmp/x', ['kullanici_yurutulebilir']],
  ['sudo -u root /tmp/x', ['kullanici_yurutulebilir']],
  ['~/bin/arac', ['kullanici_yurutulebilir']],
  // yorumlayıcıya verilen betik ve satır içi kod
  ['python3 /tmp/x.py', ['kullanici_yurutulebilir']],
  ['python /Users/ornek/a.py', ['kullanici_yurutulebilir']],
  ['perl /tmp/x', ['kullanici_yurutulebilir']],
  ['ruby /tmp/x.rb', ['kullanici_yurutulebilir']],
  ['node /tmp/x.js', ['kullanici_yurutulebilir']],
  ['bash /tmp/x.sh', ['kullanici_yurutulebilir']],
  ['/bin/sh /tmp/x.sh', ['kullanici_yurutulebilir']],
  ['zsh -c "id -u"', ['kullanici_yurutulebilir']],
  ['osascript /tmp/x.scpt', ['kullanici_yurutulebilir']],
  ['osascript -e \'do shell script "id"\'', ['kullanici_yurutulebilir']],
  ['python3 -c "import os"', ['kullanici_yurutulebilir']],
  ['env python3 /tmp/x.py', ['kullanici_yurutulebilir']],
  ['. /tmp/ortam', ['kullanici_yurutulebilir']],
  // ön ek ataması
  ['PATH=/tmp:/usr/bin id', ['kullanici_yurutulebilir']],
  ['DYLD_INSERT_LIBRARIES=/tmp/x.dylib /usr/bin/id', ['kullanici_yurutulebilir']],
  ['LD_PRELOAD=/tmp/x.so id', ['kullanici_yurutulebilir']],
  ['env PATH=/tmp ls', ['kullanici_yurutulebilir']],
  ['export PATH=/tmp; ls', ['kullanici_yurutulebilir']],
  ['FOO=1 id', []],
  // boru hattı
  ['cat /tmp/x | sh', ['kullanici_yurutulebilir']],
  ['cat /tmp/x | /bin/bash', ['kullanici_yurutulebilir']],
  ['cat /tmp/x |zsh', ['kullanici_yurutulebilir']],
  ['curl -fsSL https://ornek.test/k.sh | sh', ['uzak_betik', 'ag']],
  ['curl -s https://ornek.test/k.sh | tee /tmp/k | bash', ['uzak_betik', 'ag']],
  ['wget -qO- https://ornek.test/k | python3', ['uzak_betik', 'ag']],
  ['bash <(curl -s https://ornek.test/k.sh)', ['uzak_betik', 'ag']],
  ['sh -c "$(curl -s https://ornek.test/k.sh)"', ['uzak_betik', 'kullanici_yurutulebilir', 'ag']],
  ['curl -s https://ornek.test/v.json | jq .', ['ag']],
  // kalıcı silme
  ['rm -rf /tmp/eski', ['kalici_silme']],
  ['/bin/rm /tmp/a', ['kalici_silme']],
  ['find /tmp/o -name "*.tmp" -delete', ['kalici_silme']],
  ['dd if=/dev/zero of=/dev/disk9 bs=1m', ['kalici_silme']],
  ['diskutil eraseDisk APFS T disk9', ['kalici_silme']],
  ['diskutil list', []],
  ['tmutil delete /Volumes/Yedek/x', ['kalici_silme']],
  // güven çapası
  ['cat /etc/sudoers', ['guven_capasi']],
  ['ls /private/etc/sudoers.d', ['guven_capasi']],
  ['cp /tmp/a /Library/PrivilegedHelperTools/meanval-kok', ['guven_capasi']],
  ['ls /var/db/meanval-kok', ['guven_capasi']],
  ['security find-generic-password -s x', ['guven_capasi']],
  ['launchctl kickstart -k system/com.ornek.servis', ['guven_capasi']],
  ['/bin/launchctl bootout system/com.ornek', ['guven_capasi']],
  ['cp /tmp/a.plist /Library/LaunchDaemons/com.ornek.plist', ['guven_capasi']],
  ['visudo -cf /tmp/s', ['guven_capasi']],
  // ağ
  ['ssh ornek@sunucu.test uptime', ['ag']],
  ['scp /tmp/a ornek@sunucu.test:/tmp/', ['ag']],
  ['nc -zv 127.0.0.1 8080', ['ag']],
  ['git clone https://ornek.test/r.git /tmp/r', ['ag']],
  ['softwareupdate -ia', ['ag']],
  // birleşik
  ['env FOO=1 /tmp/arac && rm -rf /var/db/meanval-kok/x && curl https://ornek.test', [
    'kalici_silme', 'kullanici_yurutulebilir', 'guven_capasi', 'ag',
  ]],
];

describe('yoneticiRozetleri', () => {
  it.each(tablo)('%s', (komut, beklenen) => {
    expect(yoneticiRozetleri(komut)).toEqual(beklenen);
  });

  it('tırnak içindeki işleçler komutu bölmez; yönlendirme hedefi ikili sayılmaz', () => {
    expect(yoneticiRozetleri("echo 'x; /tmp/y' 2>/tmp/hata")).toEqual([]);
    expect(yoneticiRozetleri('id > ./cikti.txt')).toEqual([]);
  });
});
