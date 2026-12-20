// Canlı yazıda disk ve onaylı yapılandırma birlikte doğrulanır.
import { readFileSync } from 'node:fs';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { parseDocument } from 'yaml';
import { icerikOzetiHesapla, type ConfigYazici } from '../config/yazici.js';

export const MEANVAL = 'meanval';

export interface OfisYamlBagi {
  dosyaYolu: string;
  yazici: ConfigYazici;
  etkinYapilandirma: () => OfisYaml | null;
  onayliOzetAl: () => string | null;
}

/** CRM kaynak projesi `crm.kaynak`'tan gelir; proje Meanval kurumunda olmalıdır. */
function crmHedefi(veri: OfisYaml | null): string | null {
  if (!veri) return null;
  const crm = veri.crm;
  const projeler = veri.projeler ?? {};
  if (!crm?.url || crm.tasiyici === 'showcase-prisma-bridge' ||
      !Object.hasOwn(projeler, crm.kaynak) || projeler[crm.kaynak]?.kurum !== MEANVAL) return null;
  const url = new URL(crm.url);
  return url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash &&
    !url.username && !url.password ? url.origin : null;
}

export function showcaseBagiAl(bag: OfisYamlBagi, hedef: string | null): string | null {
  if (hedef === null) return null;
  try {
    const ham = readFileSync(bag.dosyaYolu, 'utf8');
    const ozet = icerikOzetiHesapla(ham);
    if (ozet !== bag.onayliOzetAl() || crmHedefi(bag.etkinYapilandirma()) !== hedef) return null;
    const belge = parseDocument(ham, { uniqueKeys: true });
    if (belge.errors.length > 0) return null;
    const disk = OfisYamlSemasi.safeParse(belge.toJS());
    return disk.success && crmHedefi(disk.data) === hedef ? ozet : null;
  } catch {
    return null;
  }
}
