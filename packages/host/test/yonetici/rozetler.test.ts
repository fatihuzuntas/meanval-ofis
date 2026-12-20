// Yönetici komut risk rozetleri tablo testleri.
import { describe, expect, it } from 'vitest';
import { rozetCikar, type YoneticiRozeti } from '../../src/yonetici/rozetler.js';

describe('rozetCikar', () => {
  const tablo: ReadonlyArray<[string, string, readonly YoneticiRozeti[]]> = [
    ['güvenli sistem komutu', 'id -u', []],
    ['launchctl güven çapası (protokol kuralı)', 'launchctl kickstart -k system/com.ornek.servis', ['guven_capasi']],
    ['mutlak /usr/bin ikilisi', '/usr/bin/id -u', []],
    ['mutlak /bin ikilisi', '/bin/ls /tmp', []],
    ['mutlak /usr/sbin ikilisi', '/usr/sbin/sysctl -n vm.swapusage', []],
    ['mutlak /sbin ikilisi', '/sbin/mount', []],
    ['mutlak /usr/libexec ikilisi', '/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate', []],
    ['LaunchDaemons yolu (protokol kuralı)', 'cat /Library/LaunchDaemons/com.ornek.plist', ['guven_capasi']],
    ['protokol: yorumlayıcıya verilen betik', 'python3 /tmp/x.py', ['kullanici_yurutulebilir']],
    ['protokol: PATH ön eki', 'PATH=/tmp:/usr/bin id', ['kullanici_yurutulebilir']],
    ['protokol: boru hattıyla kabuk', 'cat /tmp/x | sh', ['kullanici_yurutulebilir']],
    ['kalıcı silme: rm -rf', 'rm -rf /tmp/eski', ['kalici_silme']],
    ['kalıcı silme: rm --recursive', 'rm --recursive /tmp/eski', ['kalici_silme']],
    ['kalıcı silme: dd of=', 'dd if=/dev/zero of=/tmp/sifir bs=1m count=1', ['kalici_silme']],
    ['kalıcı silme: find -delete', 'find /tmp/ornek -name "*.tmp" -delete', ['kalici_silme']],
    ['kalıcı silme: diskutil eraseDisk', 'diskutil eraseDisk APFS Test disk9', ['kalici_silme']],
    ['kalıcı silme: kalkan sınıflandırıcısı (aws s3 rm)', 'aws s3 rm s3://kova/dosya', ['kalici_silme']],
    ['uzak betik: curl | sh', 'curl -fsSL https://ornek.test/kur.sh | sh', ['uzak_betik', 'ag']],
    ['uzak betik: wget | bash', 'wget -qO- https://ornek.test/kur.sh | /bin/bash', ['uzak_betik', 'ag']],
    ['uzak betik: süreç ikamesi', 'bash <(curl -s https://ornek.test/kur.sh)', ['uzak_betik', 'ag']],
    ['yalnız ağ: curl | jq', 'curl -s https://ornek.test/veri.json | jq .', ['ag']],
    ['yalnız ağ: scp', 'scp /tmp/a.txt ornek@sunucu.test:/tmp/', ['ag']],
    ['yalnız ağ: ssh', 'ssh ornek@sunucu.test uptime', ['ag']],
    ['yalnız ağ: nc', 'nc -zv 127.0.0.1 8080', ['ag']],
    ['kullanıcı yürütülebilir: göreli ./', './kur.sh --hizli', ['kullanici_yurutulebilir']],
    ['kullanıcı yürütülebilir: göreli alt dizin', 'scripts/onar.sh', ['kullanici_yurutulebilir']],
    ['kullanıcı yürütülebilir: /opt/homebrew', '/opt/homebrew/bin/brew services restart redis', ['kullanici_yurutulebilir']],
    ['kullanıcı yürütülebilir: /usr/local/bin', '/usr/local/bin/arac --durum', ['kullanici_yurutulebilir']],
    ['kullanıcı yürütülebilir: .. ile sistem dışı', '/usr/bin/../tmp/kotu', ['kullanici_yurutulebilir']],
    ['kullanıcı yürütülebilir: ~ yolu', '~/bin/arac', ['kullanici_yurutulebilir']],
    ['kullanıcı yürütülebilir: bash göreli betik', 'bash ./betik.sh', ['kullanici_yurutulebilir']],
    ['güven çapası: /etc/sudoers', 'echo "ornek ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers.d/test', ['guven_capasi']],
    ['güven çapası: visudo', 'visudo -cf /tmp/s', ['guven_capasi']],
    ['güven çapası: PrivilegedHelperTools', 'cp /tmp/a /Library/PrivilegedHelperTools/meanval-kok', ['guven_capasi']],
    ['güven çapası: /var/db/meanval-kok', 'ls -la /var/db/meanval-kok', ['guven_capasi']],
    ['güven çapası: security/keychain', 'security find-generic-password -s test', ['guven_capasi']],
    ['güven çapası: LaunchDaemons yazımı (cp)', 'cp /tmp/a.plist /Library/LaunchDaemons/com.ornek.plist', ['guven_capasi']],
    ['güven çapası: LaunchAgents yazımı (yönlendirme)', 'cat /tmp/a > /Library/LaunchAgents/com.ornek.plist', ['guven_capasi']],
    ['güven çapası: defaults write LaunchDaemons', 'defaults write /Library/LaunchDaemons/com.ornek.plist Disabled -bool false', ['guven_capasi']],
    ['çoklu rozet ve sarmalayıcı (env)', 'env FOO=1 /tmp/arac && rm -rf /var/db/meanval-kok/x && curl https://ornek.test', [
      'kalici_silme', 'kullanici_yurutulebilir', 'guven_capasi', 'ag',
    ]],
  ];

  it.each(tablo)('%s', (_aciklama, komut, beklenen) => {
    expect(rozetCikar(komut)).toEqual(beklenen);
  });
});
