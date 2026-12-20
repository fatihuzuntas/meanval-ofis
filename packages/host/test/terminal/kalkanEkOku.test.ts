// Ek dizininde salt okunur ölçüm komutu: saf kurucunun kabul ve ret sınırları.
import { describe, expect, it } from 'vitest';
import { ekSaltOkunur } from '../../src/terminal/kalkanEkOku.js';

const EK = '/veri/Application Support/kosular/t1/ekler';
const ekte = (yol: string) => yol.startsWith(EK + '/');
const gorsel = `'${EK}/a.png'`;
const kur = (komut: string) => ekSaltOkunur(komut, ekte);

describe('kabul', () => {
  it('sips -g yinelenen, boşluklu yol: mutlak ikili ve tek tırnaklı argümanlar', () => {
    expect(kur(`sips -g pixelWidth -g pixelHeight ${gorsel}`))
      .toBe(`/usr/bin/sips '-g' 'pixelWidth' '-g' 'pixelHeight' '${EK}/a.png'`);
    expect(kur(`sips --getProperty format ${gorsel}`)).toBe(`/usr/bin/sips '--getProperty' 'format' '${EK}/a.png'`);
  });

  it('file, ls ve stat izinli seçeneklerle', () => {
    expect(kur(`file -b --mime-type ${gorsel}`)).toBe(`/usr/bin/file '-b' '--mime-type' '${EK}/a.png'`);
    expect(kur(`file -I ${gorsel}`)?.startsWith('/usr/bin/file ')).toBe(true);
    expect(kur(`ls -lah '${EK}/b.png' '${EK}/a.png'`)?.startsWith('/bin/ls ')).toBe(true);
    expect(kur(`stat ${gorsel}`)).toBe(`/usr/bin/stat '${EK}/a.png'`);
    expect(kur(`stat -x ${gorsel}`)).toBe(`/usr/bin/stat '-x' '${EK}/a.png'`);
  });
});

describe('ret', () => {
  it('yazan ya da dışa çıkaran sips seçenekleri', () => {
    for (const komut of [
      `sips --out '${EK}/b.png' -g a ${gorsel}`, `sips -s format jpeg ${gorsel}`, `sips -j x ${gorsel}`,
      `sips -Z 800 ${gorsel}`, `sips -g ${gorsel}`, `sips -g pixel1 ${gorsel}`,
    ]) expect({ komut, s: kur(komut) }).toEqual({ komut, s: undefined });
  });

  it('başka komutlar, izinsiz seçenekler, yol yok', () => {
    for (const komut of [
      `cp ${gorsel} '${EK}/b.png'`, `cat ${gorsel}`, `ls -R '${EK}'`, `ls -la`, `file -f ${gorsel}`,
      `stat -f %N ${gorsel}`, `sips -g pixelWidth`, `/usr/bin/sips -g a ${gorsel}`, `env sips -g a ${gorsel}`,
      '', `   `,
    ]) expect({ komut, s: kur(komut) }).toEqual({ komut, s: undefined });
  });

  it('zincir, yönlendirme, boru, değişken, açılım, satır sonu', () => {
    for (const komut of [
      `sips -g a ${gorsel} && file ${gorsel}`, `file ${gorsel}; ls ${gorsel}`, `file ${gorsel} > /tmp/x`,
      `file ${gorsel} | cat`, `file "$HOME"`, `file \`pwd\``, `file $(pwd)`, `file ${gorsel} &`,
      `file ${gorsel}\nls ${gorsel}`, `file '${EK}/*.png'`, `file '${EK}/{a,b}.png'`, `file '${EK}/~x'`,
      `file '${EK}/a?.png'`, `file '${EK}/../ayar.json'`, `file (${gorsel})`,
    ]) expect({ komut, s: kur(komut) }).toEqual({ komut, s: undefined });
  });

  it('ek dışı, göreli ya da karışık yol', () => {
    for (const komut of [
      `file '/etc/passwd'`, `file a.png`, `file ${gorsel} '/etc/passwd'`, `file '${EK}x/a.png'`,
      `file '${EK}'`, `ls '/veri/kosular/t2/ekler/a.png'`,
    ]) expect({ komut, s: kur(komut) }).toEqual({ komut, s: undefined });
  });

  it('4000 karakteri aşan komut', () => {
    expect(kur(`file '${EK}/${'a'.repeat(4000)}.png'`)).toBeUndefined();
  });
});
