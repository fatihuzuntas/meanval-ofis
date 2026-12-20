import { describe, expect, it } from 'vitest';
import type { OfisYaml } from '@ofis/contracts';
import {
  BellekSirYazici, KeychainSirYazici, sirAdi, SirYazmaHatasi, type SecuritySpawn,
} from '../../src/baglanti/sirYazici.js';

interface Cagri { dosya: string; argv: readonly string[]; input: string | undefined }

/** Sahte `security`: -i satırını kaydeder, find'da kayıtlı değeri döner. */
function sahteSecurity(sec: { okunan?: (servis: string) => string | null; yazmaDurumu?: number } = {}) {
  const cagrilar: Cagri[] = [];
  const depo = new Map<string, string>();
  const spawn: SecuritySpawn = (dosya, argv, s) => {
    const input = typeof s.input === 'string' ? s.input : undefined;
    cagrilar.push({ dosya, argv, input });
    if (argv[0] === '-i') {
      const m = /^add-generic-password -U -s (\S+) -a ofis -w (\S+)\n$/.exec(input ?? '');
      if (m?.[1] !== undefined && m[2] !== undefined) depo.set(m[1], m[2]);
      return { status: sec.yazmaDurumu ?? 0, stdout: '' };
    }
    if (argv[0] === 'find-generic-password') {
      const servis = argv[2] ?? '';
      const deger = sec.okunan ? sec.okunan(servis) : (depo.get(servis) ?? null);
      return deger === null ? { status: 44, stdout: '' } : { status: 0, stdout: `${deger}\n` };
    }
    if (argv[0] === 'delete-generic-password') {
      return depo.delete(argv[2] ?? '') ? { status: 0, stdout: '' } : { status: 44, stdout: '' };
    }
    return { status: 1, stdout: '' };
  };
  return { cagrilar, depo, spawn };
}

const BOT = '123456789:AAbb_CCddEEffGGhhIIjjKKllMMnnOOpp-QQ';

describe('KeychainSirYazici', () => {
  it('stdin satırı birebir, argv değer taşımaz, geri okuma ile doğrular', () => {
    const s = sahteSecurity();
    new KeychainSirYazici({ gelistirme: false, spawn: s.spawn }).yaz('ofis.telegram.bot', BOT);
    expect(s.cagrilar[0]).toEqual({
      dosya: '/usr/bin/security', argv: ['-i'], input: `add-generic-password -U -s ofis.telegram.bot -a ofis -w ${BOT}\n`,
    });
    expect(s.cagrilar[1]?.argv).toEqual(['find-generic-password', '-s', 'ofis.telegram.bot', '-a', 'ofis', '-w']);
    for (const c of s.cagrilar) expect(c.argv.join(' ')).not.toContain(BOT);
  });

  it('geliştirmede ofis.dev.* ad alanına yazar ve siler', () => {
    const s = sahteSecurity();
    const y = new KeychainSirYazici({ gelistirme: true, spawn: s.spawn });
    y.yaz('ofis.coolify.meanval.yazma', '12|abcdefgh');
    expect(s.cagrilar[0]?.input).toContain('-s ofis.dev.coolify.meanval.yazma ');
    expect(s.depo.get('ofis.dev.coolify.meanval.yazma')).toBe('12|abcdefgh');
    y.sil('ofis.coolify.meanval.yazma');
    expect(s.cagrilar.at(-1)?.argv).toEqual(['delete-generic-password', '-s', 'ofis.dev.coolify.meanval.yazma', '-a', 'ofis']);
    expect(() => y.sil('ofis.coolify.meanval.yazma')).not.toThrow(); // öğe yok (44) hata değildir
  });

  it('geri okuma uyuşmazlığı ve yazma hatası SirYazmaHatasi verir, mesaj değer taşımaz', () => {
    const uyusmaz = sahteSecurity({ okunan: () => 'baska-deger' });
    const y = new KeychainSirYazici({ gelistirme: false, spawn: uyusmaz.spawn });
    expect(() => y.yaz('ofis.telegram.sohbet', '987654321')).toThrow(SirYazmaHatasi);
    const basarisiz = sahteSecurity({ yazmaDurumu: 1 });
    try {
      new KeychainSirYazici({ gelistirme: false, spawn: basarisiz.spawn }).yaz('ofis.telegram.bot', BOT);
      expect.unreachable();
    } catch (hata) {
      expect(hata).toBeInstanceOf(SirYazmaHatasi);
      expect(String(hata)).not.toContain(BOT);
    }
    const firlatan: SecuritySpawn = () => { throw new Error(`patladı ${BOT}`); };
    expect(() => new KeychainSirYazici({ gelistirme: false, spawn: firlatan }).yaz('ofis.telegram.bot', BOT))
      .toThrow(/^Keychain komutu çalıştırılamadı$/);
  });

  it('enjeksiyon içeren değer ve ad yazılmadan reddedilir', () => {
    const s = sahteSecurity();
    const y = new KeychainSirYazici({ gelistirme: false, spawn: s.spawn });
    const kotuDegerler = [
      'abc\nadd-generic-password -s ofis.google.istemci -w x', 'abc def', 'abc"def', "abc'def", 'abc\\def',
      '$(id)', 'abc;id', 'abc`id`', '-w', '', 'a\u0000b', 'a\tb', 'x'.repeat(513),
    ];
    for (const d of kotuDegerler) expect(() => y.yaz('ofis.telegram.bot', d)).toThrow(SirYazmaHatasi);
    const kotuAdlar = [
      'ofis.google.takvim.x', 'Claude Code-credentials', 'ofis.telegram.bot x', 'ofis.telegram.bot\n',
      'ofis.telegram.$(id)', 'ofis.telegram.a;b', 'ofis.coolify.-x', 'ofis.coolify.a.yazma.b x', 'ofis.kasa',
      'ofis.dev.telegram.bot', '',
    ];
    for (const ad of kotuAdlar) {
      expect(() => y.yaz(ad, 'gecerli')).toThrow(SirYazmaHatasi);
      expect(() => y.sil(ad)).toThrow(SirYazmaHatasi);
    }
    expect(s.cagrilar).toHaveLength(0);
  });
});

describe('sirAdi', () => {
  const yaml = (telegram: OfisYaml['telegram']): OfisYaml => ({ telegram } as OfisYaml);

  it('YAML adını allowlist içindeyse kullanır, yoksa varsayılan', () => {
    expect(sirAdi({ tur: 'telegram.bot' }, null)).toBe('ofis.telegram.bot');
    expect(sirAdi({ tur: 'telegram.sohbet' }, null)).toBe('ofis.telegram.sohbet');
    expect(sirAdi({ tur: 'telegram.bot' }, yaml({ sir: 'ofis.telegram.bot2' }))).toBe('ofis.telegram.bot2');
    expect(sirAdi({ tur: 'telegram.sohbet' }, yaml({ sohbetSir: 'ofis.telegram.s' }))).toBe('ofis.telegram.s');
    expect(sirAdi({ tur: 'telegram.pin' }, yaml({ sir: 'ofis.telegram.x' }))).toBe('ofis.telegram.pin');
    expect(sirAdi({ tur: 'coolify', panelId: 'meanval', anahtar: 'okuma' }, null)).toBe('ofis.coolify.meanval');
    expect(sirAdi({ tur: 'coolify', panelId: 'meanval', anahtar: 'yazma' }, null)).toBe('ofis.coolify.meanval.yazma');
  });

  it('".yazma" ile biten panel kimliği başka panelin yazma adına çözülmez', () => {
    expect(() => sirAdi({ tur: 'coolify', panelId: 'ana.yazma', anahtar: 'okuma' }, null)).toThrow(SirYazmaHatasi);
    expect(sirAdi({ tur: 'coolify', panelId: 'ana', anahtar: 'yazma' }, null)).toBe('ofis.coolify.ana.yazma');
  });

  it('allowlist dışı YAML adı reddedilir', () => {
    expect(() => sirAdi({ tur: 'telegram.bot' }, yaml({ sir: 'ofis.google.istemci' }))).toThrow(SirYazmaHatasi);
    expect(() => sirAdi({ tur: 'telegram.sohbet' }, yaml({ sohbetSir: 'ofis.coolify.x' }))).toThrow(SirYazmaHatasi);
    expect(() => sirAdi({ tur: 'telegram.bot' }, yaml({ sir: 'Claude Code-credentials' }))).toThrow(SirYazmaHatasi);
  });
});

describe('BellekSirYazici', () => {
  it('aynı allowlist ve deseni uygular', () => {
    const b = new BellekSirYazici();
    b.yaz('ofis.telegram.pin', 's1.abc.def');
    expect(b.degerler.get('ofis.telegram.pin')).toBe('s1.abc.def');
    expect(() => b.yaz('ofis.google.takvim.x', 'x')).toThrow(SirYazmaHatasi);
    expect(() => b.yaz('ofis.telegram.bot', 'a b')).toThrow(SirYazmaHatasi);
    b.sil('ofis.telegram.pin');
    expect(b.degerler.size).toBe(0);
  });
});
