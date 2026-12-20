// Yönetici komutu protokolü: imzalanan metin vektörü, imza, yasak karakter, şema strictliği.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  b64d, b64e, birlesimHamAnahtari, cwdGecerliMi, ed25519Dogrula, ed25519Imzala, komutGecerliMi, kimlikUret, MacYukSemasi,
  parmakIzi, pkcs8IceAktar, TelYukSemasi, TUR_SINIFI, utf8, YASAK_KARAKTER, YONETICI_CWD_EN_COK, YONETICI_KOMUT_EN_COK,
  yoneticiOnayMetni,
} from '../src/index.js';
import karakter from './vektorler/yonetici-karakter.json' with { type: 'json' };
import vektor from './vektorler/yonetici-onay.json' with { type: 'json' };

const ID = kimlikUret();
const istek = {
  istekId: vektor.istek.istekId, komut: vektor.istek.komut, cwd: vektor.istek.cwd, isteyen: 'proje selvi terminali',
  dogrulanmis: true, sureSn: vektor.istek.sureSn, bitis: vektor.istek.bitisMs, nonce: vektor.istek.nonce,
  makineId: vektor.istek.makineId, rozetler: ['kalici_silme'],
};
const liste = { tur: 'yonetici.liste', modRev: 0, rev: 1, kurulum: { durum: 'kurulu', parmakIzi: vektor.parmakIzi }, istekler: [istek] };
const imza = b64e(new Uint8Array(64));

describe('onay metni vektörü', () => {
  it('metin birebir ve özetler bağımsız hesapla aynı', async () => {
    expect(createHash('sha256').update(vektor.istek.cwd).digest('hex')).toBe(vektor.cwdSha256);
    expect(createHash('sha256').update(vektor.istek.komut).digest('hex')).toBe(vektor.komutSha256);
    const metin = await yoneticiOnayMetni(vektor.istek);
    expect(metin).toBe(vektor.onayMetni);
    expect(metin.endsWith('\n')).toBe(false);
    expect(metin.split('\n')).toHaveLength(8);
  });

  it('parmak izi: 16 bayt, 4lü gruplar', async () => {
    const p = await parmakIzi(b64d(vektor.acik));
    expect(p).toBe(vektor.parmakIzi);
    expect(p).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);
  });

  it('vektör imzası doğrulanır, yeniden imza aynı (deterministik)', async () => {
    expect(await ed25519Dogrula(vektor.acik, vektor.imza, utf8(vektor.onayMetni))).toBe(true);
    const { gizli } = await pkcs8IceAktar(vektor.gizliPkcs8, 'Ed25519');
    expect(b64e(await ed25519Imzala(gizli, utf8(vektor.onayMetni)))).toBe(vektor.imza);
  });

  it('bozuk imza, değişmiş alan ve yanlış anahtar reddedilir', async () => {
    const bozuk = b64d(vektor.imza);
    bozuk[0] = (bozuk[0] ?? 0) ^ 1;
    expect(await ed25519Dogrula(vektor.acik, bozuk, utf8(vektor.onayMetni))).toBe(false);
    for (const alan of [{ komut: `${vektor.istek.komut} ` }, { sureSn: 121 }, { bitisMs: 1 }, { makineId: 'Baska-Makine_0123456789' }]) {
      const metin = await yoneticiOnayMetni({ ...vektor.istek, ...alan });
      expect(await ed25519Dogrula(vektor.acik, vektor.imza, utf8(metin))).toBe(false);
    }
    expect(await ed25519Dogrula(b64e(new Uint8Array(32).fill(7)), vektor.imza, utf8(vektor.onayMetni))).toBe(false);
  });
});

describe('yasak karakter ve komut sınırı', () => {
  it.each(['\n', '\r', '\t', '\0', '\u001B', '\u007F', '\u0085', '\u009F', '​', '‏', '‪', '‮', '⁦', '⁩', '﻿'])(
    'reddedilir: U+%#x', (k) => {
      expect(YASAK_KARAKTER.test(`ls${k}x`)).toBe(true);
      expect(komutGecerliMi(`ls${k}x`)).toBe(false);
      expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, komut: `ls${k}x` }] }).success).toBe(false);
      expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, cwd: `/a${k}b` }] }).success).toBe(false);
    },
  );

  it('sınırlar ve sıradan karakterler', () => {
    expect(komutGecerliMi('echo "çğ ü" | wc -c')).toBe(true);
    expect(komutGecerliMi('')).toBe(false);
    expect(komutGecerliMi('a'.repeat(YONETICI_KOMUT_EN_COK))).toBe(true);
    expect(komutGecerliMi('a'.repeat(YONETICI_KOMUT_EN_COK + 1))).toBe(false);
    expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, komut: 'a'.repeat(4001) }] }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, cwd: 'a'.repeat(1025) }] }).success).toBe(false);
  });
});

describe('ortak karakter vektörü (yonetici-karakter.json)', () => {
  const kodNoktasi = (u: string) => String.fromCodePoint(Number.parseInt(u.slice(2), 16));
  const komutKabul = (komut: string) => MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, komut }] }).success;
  const cwdKabul = (cwd: string) => MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, cwd }] }).success;

  it.each(karakter.yasakKodNoktalari)('%s komutta ve cwd\'de reddedilir', (u) => {
    const k = kodNoktasi(u);
    expect(YASAK_KARAKTER.test(`ls${k}x`)).toBe(true);
    expect(komutGecerliMi(`ls ${k}x`)).toBe(false);
    expect(cwdGecerliMi(`/tmp/a${k}b`)).toBe(false);
    expect(komutKabul(`ls ${k}x`)).toBe(false);
    expect(cwdKabul(`/tmp/a${k}b`)).toBe(false);
  });

  it('geçerli komutlar ve cwd kabul edilir', () => {
    for (const komut of karakter.gecerliKomutlar) {
      expect(komutGecerliMi(komut)).toBe(true);
      expect(komutKabul(komut)).toBe(true);
    }
    for (const cwd of karakter.gecerliCwd) {
      expect(cwdGecerliMi(cwd)).toBe(true);
      expect(cwdKabul(cwd)).toBe(true);
    }
  });

  it('NFC olmayan komut ve geçersiz cwd reddedilir', () => {
    for (const komut of karakter.nfcOlmayanKomutlar) {
      expect(komutGecerliMi(komut)).toBe(false);
      expect(komutKabul(komut)).toBe(false);
    }
    for (const cwd of karakter.gecersizCwd) {
      expect(cwdGecerliMi(cwd)).toBe(false);
      expect(cwdKabul(cwd)).toBe(false);
    }
  });

  it('uzunluk Unicode skalar sayısıyla ölçülür', () => {
    const astral = '\u{1F600}';
    expect(komutGecerliMi(astral.repeat(YONETICI_KOMUT_EN_COK))).toBe(true);
    expect(komutGecerliMi(astral.repeat(YONETICI_KOMUT_EN_COK + 1))).toBe(false);
    expect(cwdGecerliMi(`/${astral.repeat(YONETICI_CWD_EN_COK - 1)}`)).toBe(true);
    expect(cwdGecerliMi(`/${astral.repeat(YONETICI_CWD_EN_COK)}`)).toBe(false);
    expect(komutKabul(astral.repeat(YONETICI_KOMUT_EN_COK))).toBe(true);
  });
});

describe('yonetici.liste', () => {
  it('kabul, sınıf ve birleştirme', () => {
    const y = MacYukSemasi.parse(liste);
    expect(TUR_SINIFI['yonetici.liste']).toBe('durum');
    expect(birlesimHamAnahtari(y)).toBe('yonetici');
  });

  it('sonuç: son satırlar sınırlı, durum sabit', () => {
    const sonuc = { durum: 'tamam', cikisKodu: 0, sonSatirlar: Array.from({ length: 20 }, () => 'x'.repeat(500)) };
    expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, sonuc }] }).success).toBe(true);
    for (const kotu of [
      { ...sonuc, sonSatirlar: Array.from({ length: 21 }, () => 'x') }, { ...sonuc, sonSatirlar: ['x'.repeat(501)] },
      { durum: 'bitti' }, { durum: 'tamam', fazla: 1 },
    ]) expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, sonuc: kotu }] }).success).toBe(false);
  });

  it('özet/hash alanı ve fazla alan reddedilir; rozet sabit enum, en çok 8', () => {
    for (const fazla of [{ komutSha256: 'a'.repeat(64) }, { ozet: 'x' }, { cwdSha256: 'a' }]) {
      expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, ...fazla }] }).success).toBe(false);
    }
    expect(MacYukSemasi.safeParse({ ...liste, fazla: 1 }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, rozetler: ['bilinmeyen'] }] }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...liste, istekler: [{ ...istek, rozetler: Array(9).fill('ag') }] }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...liste, kurulum: { durum: 'kurulu', parmakIzi: 'abcd' } }).success).toBe(false);
  });
});

describe('yonetici.karar ve yonetici.anahtar', () => {
  const karar = { tur: 'yonetici.karar', islemId: ID, istekId: ID };

  it('onayla imza ister; reddet imzasız', () => {
    expect(TelYukSemasi.safeParse({ ...karar, karar: 'onayla', imza }).success).toBe(true);
    expect(TelYukSemasi.safeParse({ ...karar, karar: 'reddet' }).success).toBe(true);
    for (const y of [
      { ...karar, karar: 'onayla' }, { ...karar, karar: 'reddet', imza },
      { ...karar, karar: 'onayla', imza: b64e(new Uint8Array(63)) }, { ...karar, karar: 'onayla', imza: b64e(new Uint8Array(65)) },
      { ...karar, karar: 'onayla', imza: `${imza.slice(1)}+` }, { ...karar, karar: 'onayla', imza, fazla: 1 },
      { ...karar, karar: 'belki' }, { ...karar, istekId: 'kisa', karar: 'reddet' },
    ]) expect(TelYukSemasi.safeParse(y).success).toBe(false);
    expect(TUR_SINIFI['yonetici.karar']).toBe('anlik');
  });

  it('anahtar: tam 32 bayt b64url', () => {
    const acik = b64e(new Uint8Array(32).fill(1));
    expect(TelYukSemasi.safeParse({ tur: 'yonetici.anahtar', islemId: ID, acik }).success).toBe(true);
    for (const y of [
      { tur: 'yonetici.anahtar', islemId: ID, acik: b64e(new Uint8Array(31)) },
      { tur: 'yonetici.anahtar', islemId: ID, acik: b64e(new Uint8Array(33)) },
      { tur: 'yonetici.anahtar', islemId: ID },
      { tur: 'yonetici.anahtar', islemId: ID, acik, fazla: 1 },
    ]) expect(TelYukSemasi.safeParse(y).success).toBe(false);
    expect(TUR_SINIFI['yonetici.anahtar']).toBe('anlik');
  });
});
