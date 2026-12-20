// Dalga 17 P3: tanıtım turu kartı durak odasının etiketlerini örtmesin (kadraj kartın altındaki alana sığar);
// Patron Odası ve boş odalar "0 kişi oturuyor" demesin.
import { describe, expect, it } from 'vitest';
import { onerilenOfis } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { kadrajHesapla, odakKaydirmasi, payliKadraj } from '../../src/renderer/sahne/mantik/kamera.js';
import { KAMERA_FOV } from '../../src/renderer/sahne/mantik/sabitler.js';
import { turDuraklari } from '../../src/renderer/sahne/mantik/tur.js';

describe('P3 · tur durak cümleleri', () => {
  it('Patron Odası ve oturansız oda "0 kişi" demez; dolu oda kişi sayısını söyler', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: onerilenOfis });
    const duraklar = turDuraklari(d.yerlesim, d.adlar);
    for (const r of duraklar) expect(r.cumle, r.id).not.toMatch(/^0 kişi/);
    const patron = d.yerlesim.odalar.find((o) => o.patron);
    expect(patron).toBeTruthy();
    expect(duraklar.find((r) => r.id === `oda:${patron?.id ?? ''}`)?.cumle).toMatch(/[Pp]atron/);
    const dolu = d.yerlesim.odalar.find((o) => !o.gm && !o.patron && o.oturanlar.length > 0);
    expect(duraklar.find((r) => r.id === `oda:${dolu?.id ?? ''}`)?.cumle).toMatch(new RegExp(`^${dolu?.oturanlar.length ?? -1} kişi oturuyor`));
    d.birak();
  });
});

describe('P3 · tur kartı payı', () => {
  const s = { x0: 0, z0: 0, x1: 12, z1: 9 };
  it('pay yokken kadraj ve odak eskisiyle aynı', () => {
    const k = payliKadraj(s, 1000, 800, 400, 0);
    expect(k.kadraj).toEqual(kadrajHesapla(s, (1000 - 400) / 800));
    expect(k.odak).toEqual([odakKaydirmasi(400, 800, k.kadraj.mesafe), 0]);
  });

  it('üst pay: kamera uzaklaşır, görüş aşağı kayar; dikdörtgen kartın altındaki alana sığar', () => {
    const yalin = payliKadraj(s, 1000, 800, 400, 0);
    const payli = payliKadraj(s, 1000, 800, 400, 300);
    expect(payli.kadraj.mesafe).toBeGreaterThan(yalin.kadraj.mesafe);
    expect(payli.odak[1]).toBeGreaterThan(0);
    // Kartın altındaki 500 px'lik alana sığan kadraj, aynı alanı tam ekran sayan kadrajla aynı yarıçapı görür.
    const birim = (m: number) => (2 * m * Math.tan((KAMERA_FOV * Math.PI) / 360)) / 800;
    expect(payli.odak[1]).toBeCloseTo(150 * birim(payli.kadraj.mesafe));
  });
});
