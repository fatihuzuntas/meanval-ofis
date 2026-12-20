import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { KurumEsleme } from '../../src/kurum/esleme.js';
import { testKur } from '../intake/m1aYardimci.js';

type Kurulum = ReturnType<typeof testKur>;

/** Onaylı yapılandırmadaki kuruma proje tohumu ekler (kurum ve tohumlar ofis.yaml'dan gelir). */
function tohumlu(f: Kurulum, tohumlar: Record<string, { projeTohumlari: string[]; arsiv?: boolean }>): Kurulum['config'] {
  return { ...f.config, etkinYapilandirma: () => {
    const v = f.config.etkinYapilandirma();
    if (!v) return v;
    const kurumlar = { ...v.kurumlar };
    for (const [id, ek] of Object.entries(tohumlar)) kurumlar[id] = { ad: kurumlar[id]?.ad ?? id, ...kurumlar[id], ...ek };
    return { ...v, kurumlar };
  } };
}

let kok: string;
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'kurum-')); });
afterEach(() => { rmSync(kok, { recursive: true, force: true }); });

describe('kurum eşleme kartları', () => {
  it('adayları ilk açılış ve yeni projede gösterir; toplu açık kararla bir kurum ve iki proje yazar', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const adaylar = [{ projeId: 'ortak', proje: { yol: '/tmp/ortak', repoId: 'ornek/ortak', hassas: true, port: 4321 } }];
    const s = new KurumEsleme(tohumlu(f, { ark: { projeTohumlari: ['acme-site'] } }), () => adaylar);
    const once = f.yamlOku();
    const [ilk] = s.kartlar();
    expect(ilk).toMatchObject({
      projeId: 'ortak', yol: '/tmp/ortak', repoId: 'ornek/ortak',
      onerilenKurumId: 'meanval', secenekler: ['meanval', 'diger'],
    });
    adaylar.push({ projeId: 'acme-site', proje: { yol: '/tmp/acme', repoId: 'ornek/acme', hassas: false, port: 4322 } });
    const kartlar = s.kartlar();
    expect(kartlar[0]?.kartId).toBe(ilk?.kartId);
    expect(kartlar[1]?.onerilenKurumId).toBe('ark');
    expect(f.yamlOku()).toBe(once);
    await expect(s.onayla({
      yeniKurum: { id: 'ortaklik', kurum: { ad: 'Ortaklık' } },
      eslemeler: kartlar.map(k => ({
        kartId: k.kartId, projeId: k.projeId, kurumId: k.projeId === 'ortak' ? 'ortaklik' : 'ark',
      })),
    })).resolves.toEqual({ adet: 2 });
    const yaml = f.yamlOku();
    const veri = OfisYamlSemasi.parse(parse(yaml));
    expect(yaml).toContain('# Üst yorum');
    expect(veri.kurumlar.ortaklik).toEqual({ ad: 'Ortaklık' });
    expect(veri.projeler?.ortak).toMatchObject({ kurum: 'ortaklik', hassas: true, port: 4321 });
    expect(veri.projeler?.['acme-site']?.kurum).toBe('ark');
    f.yamlOnayla();
    expect(s.kartlar()).toEqual([]);
  });

  it('eski kartı reddeder, YAML değişmez; var olan proje aktarımında yorum kalır', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    let yol = '/tmp/once';
    const s = new KurumEsleme(f.config, () => [{ projeId: 'aday', proje: { yol } }]);
    const once = f.yamlOku();
    const [kart] = s.kartlar();
    if (!kart) throw new Error('Eşleme kartı yok');
    yol = '/tmp/sonra';
    await expect(s.onayla({
      eslemeler: [{ kartId: kart.kartId, projeId: 'aday', kurumId: 'meanval' }],
      yeniKurum: { id: 'meanval', kurum: { ad: 'Değişik' } },
    })).rejects.toMatchObject({ kod: 'kurum_var' });
    await expect(s.onayla({ eslemeler: [{ kartId: kart.kartId, projeId: 'aday', kurumId: 'meanval' }] }))
      .rejects.toMatchObject({ kod: 'esleme_bayat' });
    expect(f.yamlOku()).toBe(once);
    await expect(s.ata({ projeId: 'bagimsiz', kurumId: 'ark' })).resolves.toEqual({ adet: 1 });
    expect(f.yamlOku()).toContain('kurum: ark # Kurum yorumu');
  });
});

describe('kurum proje tohumları (ofis.yaml)', () => {
  it('tohum yalnız ofis.yaml kurumundan gelir; tohumsuz ya da arşivli kurumda öneri Meanval', () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const adaylar = () => [
      { projeId: 'acme-site', proje: { yol: '/tmp/acme' } },
      { projeId: 'ornek-web', proje: { yol: '/tmp/ornek' } },
    ];
    const oneriler = (s: KurumEsleme) => s.kartlar().map(k => [k.projeId, k.onerilenKurumId]);
    expect(oneriler(new KurumEsleme(f.config, adaylar))).toEqual([['acme-site', 'meanval'], ['ornek-web', 'meanval']]);
    expect(oneriler(new KurumEsleme(tohumlu(f, { ark: { projeTohumlari: ['ornek-web'] } }), adaylar)))
      .toEqual([['acme-site', 'meanval'], ['ornek-web', 'ark']]);
    expect(oneriler(new KurumEsleme(tohumlu(f, { ark: { projeTohumlari: ['ornek-web'], arsiv: true } }), adaylar)))
      .toEqual([['acme-site', 'meanval'], ['ornek-web', 'meanval']]);
  });
});

describe('kusur 14: aday kimliği klasör adından', () => {
  it('Türkçe/boşluklu ad ASCII kimliğe iner; farklı repoya ait aynı YAML kimliği sahip önekiyle ayrışır', async () => {
    const { projeKimligiOner } = await import('../../src/kurum/esleme.js');
    expect(projeKimligiOner('Selvi')).toBe('Selvi');
    expect(projeKimligiOner('Çağrı Şirketi İşleri')).toBe('cagri-sirketi-isleri');
    expect(projeKimligiOner('  ')).toBeNull();
    const f = testKur(kok, vi.fn<typeof fetch>());
    const veri = f.config.etkinYapilandirma();
    const config = { ...f.config, etkinYapilandirma: () => ({ ...veri, projeler: {
      ...veri.projeler, web: { kurum: 'ark', repoId: 'ark-org/web' }, site: { kurum: 'meanval' } } }) };
    const s = new KurumEsleme(config, () => [
      { projeId: 'web', proje: { yol: '/k/selvi/web', repoId: 'selvi-org/web' } },
      { projeId: 'web', proje: { yol: '/k/ark/web', repoId: 'ark-org/web' } },
      { projeId: 'site', proje: { yol: '/k/site', repoId: 'meanval/site' } },
    ]);
    // ark/web YAML'da (repoId) → önerilmez; selvi web → sahip önekli; `site` repoId'siz YAML projesiyle aynı sayılır.
    expect(s.kartlar().map(k => [k.projeId, k.repoId])).toEqual([['selvi-org-web', 'selvi-org/web']]);
  });
});
