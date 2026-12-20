// Sahne yerleşim anlığı: host `sahne.yerlesim` (ofis.yaml + envanter + canlı çalışanlar) varsa onu kullanır;
// yoksa/okunamazsa null döner ve sahne önerilen ofis tohumunda kalır. Kayıt modu revizyonu değişince
// eski girdi (kişisel kurum adları olabilir) hemen düşer ve host'tan yeniden alınır. Yapılandırma ya da
// envanter değişince (kusur 4) aynı revizyonda yeniden çekilir; bu sırada eski anlık kalır.
import { useEffect, useState } from 'react';
import { SahneYerlesimSonucuSemasi } from '@ofis/contracts';
import type { LayoutGirdisi } from '@ofis/yerlesim';
import type { RpcIstemcisi } from './istemci.js';
import type { OlayDeposu } from './olayDeposu.js';

/** Host `sahne.yerlesim` yanıtı: yerleşim girdisi + anlık çalışan listesi + gözlem zamanı. */
export interface SahneAnligi {
  readonly girdi: LayoutGirdisi;
  readonly calisiyor: readonly string[];
  readonly observedAt: number;
  /** Ofis sahibi (ofis.yaml `ofis.sahip`); kayıt modunda ve tanımsızken yok. */
  readonly sahip?: { readonly ad: string };
}

/**
 * Yerleşimi değiştiren host olayları: kalkan kabul/ret, etkin yapılandırma özeti değişimi (doğrudan YAML, başka
 * pencereden kurum taşıma), İş Kabul'ün yazdığı yeni proje, envanter senkronu. Proje taşıma (`proje.durum`)
 * sahnede yerinde işlenir; burada yok.
 */
export const SAHNE_YENILEYEN_OLAYLAR: ReadonlySet<string> = new Set([
  'config.onayBekliyor', 'config.degisti', 'intake.teslim', 'inventory.sync',
]);
/**
 * Yeniden çekme gecikmeleri (ms): hemen (olay sağanağı birleşir) ve host'un YAML izleyicisi yeniden
 * yükledikten sonra (CONFIG_DEBOUNCE_MS = 300 + dosya izleme gecikmesi). Aynı içerik sahneyi yeniden kurmaz.
 */
export const YENIDEN_CEKME_MS: readonly number[] = [100, 1200];

const sinyalDinleyicileri = new Set<() => void>();

/** Olay yazmayan YAML yazımından (kurum eşleme onayı) sonra açık sahnenin girdisini yeniden çektirir. */
export function sahneYenile(): void {
  for (const cb of sinyalDinleyicileri) cb();
}

function ayniAnlik(a: SahneAnligi, b: SahneAnligi): boolean {
  return JSON.stringify([a.girdi, a.calisiyor, a.sahip ?? null]) === JSON.stringify([b.girdi, b.calisiyor, b.sahip ?? null]);
}

/** Olay ve sinyal gelince gecikmeli yeniden çekme sayacı; ardışık tetikler tek dizi zamanlayıcıya iner. */
function useYenilemeSayaci(olaylar: OlayDeposu | undefined): number {
  const [tetik, setTetik] = useState(0);
  useEffect(() => {
    let zamanlayicilar: ReturnType<typeof setTimeout>[] = [];
    const planla = (): void => {
      for (const t of zamanlayicilar) clearTimeout(t);
      zamanlayicilar = YENIDEN_CEKME_MS.map((ms) => setTimeout(() => setTetik((n) => n + 1), ms));
    };
    const olayCik = olaylar?.dinle((o) => {
      if (SAHNE_YENILEYEN_OLAYLAR.has(o.type)) planla();
    });
    sinyalDinleyicileri.add(planla);
    return () => {
      olayCik?.();
      sinyalDinleyicileri.delete(planla);
      for (const t of zamanlayicilar) clearTimeout(t);
    };
  }, [olaylar]);
  return tetik;
}

/** `hazir`: bağlı ve kayıt modu doğrulanmış. Yanıt, o revizyonun kayıt modu bayrağını taşımıyorsa kullanılmaz. */
export function useSahneAnligi(
  istemci: RpcIstemcisi,
  hazir: boolean,
  modRev: number,
  kayitModu: boolean | null,
  olaylar?: OlayDeposu,
): SahneAnligi | null {
  const [durum, setDurum] = useState<{ anahtar: string; anlik: SahneAnligi } | null>(null);
  const tetik = useYenilemeSayaci(olaylar);
  const anahtar = `${modRev}:${String(kayitModu)}`;

  useEffect(() => {
    if (!hazir || kayitModu === null) {
      // Kopuşta ya da doğrulanmamış modda eski anlık tutulmaz (D5: host başka bağlantıdan mod değiştirmiş olabilir).
      setDurum(null);
      return;
    }
    let iptal = false;
    void istemci.cagir('sahne.yerlesim', {}, SahneYerlesimSonucuSemasi).then((s) => {
      // Yanıt başka bir kayıt modu durumundan geldiyse (yarış) kullanılmaz; önceki anlık (ya da tohum) kalır.
      if (iptal || s === null || !s.ok || s.veri.kayitModu !== kayitModu) return;
      const anlik: SahneAnligi = { girdi: s.veri.girdi, calisiyor: s.veri.calisiyor, observedAt: s.veri.observedAt, ...(s.veri.sahip ? { sahip: s.veri.sahip } : {}) };
      // İçerik aynıysa nesne korunur: sahne yeniden kurulmaz, süren yürüyüş bozulmaz.
      setDurum((o) => (o?.anahtar === anahtar && ayniAnlik(o.anlik, anlik) ? o : { anahtar, anlik }));
    });
    return () => {
      iptal = true;
    };
  }, [istemci, hazir, anahtar, kayitModu, tetik]);

  // Başka revizyonun ya da kayıt modunun anlığı hiç döndürülmez (eski adlar görünmez).
  return hazir && kayitModu !== null && durum?.anahtar === anahtar ? durum.anlik : null;
}

/** Geriye uyumlu yardımcı: yalnız yerleşim girdisini döndürür. */
export function useSahneGirdisi(
  istemci: RpcIstemcisi,
  hazir: boolean,
  modRev: number,
  kayitModu: boolean | null,
  olaylar?: OlayDeposu,
): LayoutGirdisi | null {
  return useSahneAnligi(istemci, hazir, modRev, kayitModu, olaylar)?.girdi ?? null;
}
