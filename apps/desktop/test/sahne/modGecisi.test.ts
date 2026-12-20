// Canlı tur YB2: kayıt→normal dönüşünde sahneye kayıt modu kilit sırasında `true` gider; normal aboneliğin geri
// okuduğu olaylar (ör. ziyaretçi) mod etkisinden önce gelirse eski modele işlenip modelle birlikte atılıyordu.
// Normale dönüşte tampondaki olaylar yeni modele geçmiş olarak işlenir; kayıt moduna geçişte asla işlenmez.
import type { Olay } from '@ofis/contracts';
import { ZIYARETCI_IDLERI } from '@ofis/sahne-model';
import { onerilenOfis } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';

const geldi = (saglayici: string, id: number): Olay => ({ type: 'ziyaretci.geldi', ts: 1, id, saglayici } as unknown as Olay);
const ilerlet = (d: SahneDenetcisi, ms: number): void => {
  for (let t = 0; t < ms; t += 50) d.adim(50);
};
const rozetler = (d: SahneDenetcisi): string[] =>
  d.karakterDurumlari().filter((k) => ZIYARETCI_IDLERI.includes(k.id)).map((k) => k.rozet ?? '').sort();

describe('YB2 · kayıt→normal dönüşünde ziyaretçi etiketleri', () => {
  it('normal aboneliğin geri okuduğu olaylar mod etkisinden önce gelse de ziyaretçiler normal modda kalır', () => {
    const d = new SahneDenetcisi({ kayitModu: true });
    d.girdiAyarla(onerilenOfis());
    // Normal aboneliğin geri okuması: sahne hâlâ kayıt modunda (Uygulama kilitte `kayitModu !== false`).
    const tampon = [geldi('agy', 11), geldi('claude', 12)];
    for (const o of tampon) d.olayGonder(o, true);
    ilerlet(d, 100);
    expect(rozetler(d)).toEqual(['Claude', 'agy']);
    // Mod etkisi sonra çalışır: model baştan kurulur, tampon geçmiş olarak yeniden işlenir.
    d.kayitModuAyarla(false, tampon);
    ilerlet(d, 100);
    expect(rozetler(d)).toEqual(['Claude', 'agy']);
    d.birak();
  });

  it('normal→kayıt geçişinde tampon yeni modele işlenmez (kayıt modu temiz başlar)', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(onerilenOfis());
    const tampon = [geldi('agy', 21)];
    d.olayGonder(tampon[0] as Olay, true);
    d.kayitModuAyarla(true, tampon);
    ilerlet(d, 100);
    expect(rozetler(d)).toEqual([]);
    d.birak();
  });

  it('mod değişmediyse tampon yeniden işlenmez (ziyaretçi çiftlenmez)', () => {
    const d = new SahneDenetcisi({ kayitModu: false });
    d.girdiAyarla(onerilenOfis());
    const tampon = [geldi('agy', 31)];
    d.olayGonder(tampon[0] as Olay, true);
    d.kayitModuAyarla(false, tampon);
    ilerlet(d, 100);
    expect(rozetler(d)).toEqual(['agy']);
    d.birak();
  });
});
