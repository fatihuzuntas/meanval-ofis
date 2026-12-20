import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { IntakeTaslagi, ProjeTanimi } from '@ofis/contracts';
import { ConfigYazimHatasi } from '../config/yazici.js';
import { katla } from '../intake/kanit.js';
import { gunEkle, istanbulGunu } from '../intake/tarih.js';
import { MEANVAL, type OfisYamlBagi } from '../showcase/bag.js';
import { icindeMi, kanonikYol, projeKokuDizini, yolGenislet } from '../yasam/yol.js';

export interface IntakeProjesi { id: string; veri: ProjeTanimi }

/**
 * Kısa, okunur kimlik: ad + oturumdan türeyen 4 karakter (aynı oturum aynı kimliği alır).
 * Çakışmada önce ek uzar (5-6), sonra sayaç artar; tam oturum kimliği taşınmaz.
 */
function kisaKimlik(slug: string, oturumId: string, dolu: ReadonlySet<string>): string {
  const ek = createHash('sha256').update(oturumId).digest('hex');
  for (let n = 4; n <= 6; n += 1) {
    const aday = `${slug}-${ek.slice(0, n)}`;
    if (!dolu.has(aday)) return aday;
  }
  for (let i = 2; ; i += 1) {
    const aday = `${slug}-${ek.slice(0, 6)}-${i}`;
    if (!dolu.has(aday)) return aday;
  }
}

export function intakeProjesiniHazirla(
  oturumId: string,
  taslak: IntakeTaslagi,
  simdi: number,
  dolu: ReadonlySet<string> = new Set(),
  projeKoku?: string,
): IntakeProjesi | null {
  const t = taslak.proje.deger;
  if (!t) return null;
  const slug = katla(t.projeAdi).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'proje';
  const coolify = taslak.coolifyHedefi.deger;
  const yol = t.yerelKlasor || join(projeKoku ?? projeKokuDizini(null), slug);
  return { id: kisaKimlik(slug, oturumId, dolu), veri: {
    kurum: MEANVAL, ad: t.projeAdi, durum: t.durum,
    yol,
    ...(t.repo ? { repoId: t.repo } : {}),
    ...(t.durum === 'gecici' ? { geciciBitis: gunEkle(istanbulGunu(simdi), 14) } : {}),
    ...(coolify?.panelId && coolify.applicationUuid
      ? { canli: { coolify: { panel: coolify.panelId, uuid: coolify.applicationUuid } } } : {}),
  } };
}

export async function intakeProjesiniYaz(bag: OfisYamlBagi, proje: IntakeProjesi): Promise<void> {
  const ozet = bag.onayliOzetAl();
  if (!ozet || proje.veri.kurum !== MEANVAL) throw new Error('Onaylı Meanval yapılandırması yok');
  try {
    await bag.yazici.belgeGuncelle(bag.dosyaYolu, doc => {
      const yol = ['projeler', proje.id];
      if (doc.hasIn(yol)) {
        // Önceki deneme YAML'ı tamamlamış olabilir. Kurum sonradan `proje.kurumAta` ile taşınmış olabilir
        // (kusur 13): kimlik oturuma özgüdür, kurum farkı kurulumu kalıcı olarak kilitlememeli.
        if (Object.entries(proje.veri).every(([k, v]) => k === 'kurum' ||
            JSON.stringify(doc.getIn([...yol, k], false)) === JSON.stringify(v))) {
          throw new ConfigYazimHatasi('Proje zaten kuruldu', [], 'yinelenen');
        }
        throw new Error('Proje kimliği kullanılıyor');
      }
      doc.setIn(yol, proje.veri);
    }, { beklenenOzet: ozet });
  } catch (e) {
    if (!(e instanceof ConfigYazimHatasi && e.kod === 'yinelenen')) throw e;
  }
  // Yalnız onaylı kayıt adımında ve projeKoku altındaysa klasörü oluştur; mevcut klasöre dokunma.
  if (proje.veri.yol) {
    const kok = kanonikYol(projeKokuDizini(bag.etkinYapilandirma()));
    const hedef = kanonikYol(yolGenislet(proje.veri.yol));
    if (icindeMi(kok, hedef) && !existsSync(hedef)) {
      await mkdir(hedef, { recursive: true });
    }
  }
}
