// Çocuk süreç testleri için: `.js` uzantılı göreli importu yanındaki `.ts` dosyasına çevirir.
// Kullanım: node --experimental-transform-types --conditions=@ofis/kaynak --import <bu dosya> <giriş.ts>
import { register } from 'node:module';
import { setImmediate, setTimeout } from 'node:timers';

register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(belirtec, baglam, sonraki) {
  if ((belirtec.startsWith('./') || belirtec.startsWith('../')) && belirtec.endsWith('.js') && baglam.parentURL) {
    const ts = new URL(belirtec.slice(0, -3) + '.ts', baglam.parentURL);
    if (existsSync(fileURLToPath(ts))) return sonraki(ts.href, baglam);
  }
  return sonraki(belirtec, baglam);
}
`),
);

// Sahip nöbeti: IPC ile açılan test alt süreci (sahte/gerçek host), sahibi (vitest işçisi) ölünce IPC
// kopar; SIGTERM ile kapanır (host kendi temizliğini yapar), 5 sn'de kapanmazsa çıkar. SIGTERM bir tur
// ertelenir: girişin kendi 'disconnect' dinleyicisi önce çalışsın. Kanal unref: dinleyici alt sürecin
// olağan çıkışını engellemez.
if (process.channel) {
  process.once('disconnect', () => {
    setTimeout(() => process.exit(129), 5000).unref();
    setImmediate(() => process.kill(process.pid, 'SIGTERM'));
  });
  process.channel.unref();
}
