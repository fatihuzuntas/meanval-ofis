import { describe, expect, it } from 'vitest';
import { HIZ_BEKLEME_MS, hizSiniriMi, YAZIM_ARALIGI_MS, YazimKuyrugu } from '../../src/finansCalisani/hiz.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { sahteSaat } from './ortak.js';

const hiz = () => new IpcHatasi('crm_hiz_siniri', 'Showcase hız sınırı');

describe('YazimKuyrugu', () => {
  it('iki yazım arasında en az 3,5 sn bekler', async () => {
    const saat = sahteSaat();
    const k = new YazimKuyrugu(saat);
    const anlar: number[] = [];
    await Promise.all([1, 2, 3].map(() => k.sirala(async () => { anlar.push(saat.simdi()); })));
    expect(anlar[1]! - anlar[0]!).toBeGreaterThanOrEqual(YAZIM_ARALIGI_MS);
    expect(anlar[2]! - anlar[1]!).toBeGreaterThanOrEqual(YAZIM_ARALIGI_MS);
  });

  it('hız sınırında 60 sn bekleyip yeniden dener', async () => {
    const saat = sahteSaat();
    const k = new YazimKuyrugu(saat);
    let n = 0;
    const sonuc = await k.sirala(async () => {
      n += 1;
      if (n < 3) throw hiz();
      return 'tamam';
    });
    expect(sonuc).toBe('tamam');
    expect(n).toBe(3);
    expect(saat.beklemeler.filter((b) => b === HIZ_BEKLEME_MS)).toHaveLength(2);
  });

  it('üç denemeden sonra hatayı geçirir; sıradaki iş yine çalışır', async () => {
    const saat = sahteSaat();
    const k = new YazimKuyrugu(saat);
    let n = 0;
    await expect(k.sirala(async () => { n += 1; throw hiz(); })).rejects.toMatchObject({ kod: 'crm_hiz_siniri' });
    expect(n).toBe(3);
    await expect(k.sirala(async () => 'sonraki')).resolves.toBe('sonraki');
  });

  it('hız sınırı dışındaki hata yeniden denenmez', async () => {
    const k = new YazimKuyrugu(sahteSaat());
    let n = 0;
    await expect(k.sirala(async () => { n += 1; throw new IpcHatasi('onizleme_bayat', 'x'); })).rejects.toMatchObject({ kod: 'onizleme_bayat' });
    expect(n).toBe(1);
  });

  it('koşu bittiyse yeni deneme başlamaz', async () => {
    const k = new YazimKuyrugu(sahteSaat());
    let surer = true;
    let n = 0;
    await expect(k.sirala(async () => { n += 1; surer = false; throw hiz(); }, () => surer)).rejects.toMatchObject({ kod: 'kosu_bitti' });
    expect(n).toBe(1);
  });

  it('429 nedenli crm_erisim_yok da hız sınırıdır', () => {
    const e = new IpcHatasi('crm_erisim_yok', 'x');
    expect(hizSiniriMi(e)).toBe(false);
    Object.defineProperty(e, 'cause', { value: { httpDurum: 429 } });
    expect(hizSiniriMi(e)).toBe(true);
    expect(hizSiniriMi(new Error('x'))).toBe(false);
  });
});
