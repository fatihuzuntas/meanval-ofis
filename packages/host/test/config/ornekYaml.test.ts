import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ofisYamlCozumle } from '../../src/config/yukleyici.js';

const KOK = fileURLToPath(new URL('../../../../', import.meta.url));
const ORNEK = 'ofis.example.yaml';

describe('ofis.example.yaml', () => {
  it('gerçek çözümleyiciyle geçerli ve asgari kurum/hesap kümesini taşır', () => {
    const cozum = ofisYamlCozumle(readFileSync(join(KOK, ORNEK), 'utf8'), { dosyaYolu: ORNEK });
    expect(cozum.durum, JSON.stringify(cozum)).toBe('gecerli');
    if (cozum.durum !== 'gecerli') return;
    expect(Object.keys(cozum.veri.kurumlar)).toEqual(['meanval', 'kisisel']);
    expect((cozum.veri.hesaplar ?? []).map((h) => h.id)).toEqual(['claude-ana']);
    expect(cozum.veri.kurumlar.meanval?.projeTohumlari).toEqual(['ornek-site']);
    expect(cozum.veri.crm).toBeUndefined();
    expect(cozum.veri.telegram).toBeUndefined();
    expect(cozum.veri.mobil).toBeUndefined();
  });

  it('yorumlu isteğe bağlı anahtarlar açılınca da geçerli kalır', () => {
    const metin = readFileSync(join(KOK, ORNEK), 'utf8')
      .replace('  # sahip:\n  #   ad:', '  sahip:\n    ad:')
      .replace('# fiyat:\n#   kalibrasyonOnDolgu:\n#     paraBirimi:', 'fiyat:\n  kalibrasyonOnDolgu:\n    paraBirimi:')
      .replace('#     saatlikKurus', '    saatlikKurus');
    const cozum = ofisYamlCozumle(metin, { dosyaYolu: ORNEK });
    expect(cozum.durum, JSON.stringify(cozum)).toBe('gecerli');
    if (cozum.durum === 'gecerli') {
      expect(cozum.veri.ofis.sahip?.ad).toBe('Ayşe Örnek');
      expect(cozum.veri.fiyat?.kalibrasyonOnDolgu.saatlikKurus).toBe(100000);
    }
  });
});
