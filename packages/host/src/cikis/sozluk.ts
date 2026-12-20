// Kayıt modu sözlüğü (plan §8.5): etkin ofis.yaml'dan gerçek ad → takma ad. Proje kimliği,
// klasör adı, görünen ad, kurum adı, alan adları ve Coolify uygulama/panel adları kapsanır.
// Takma adı yazılmamış öğe nötr sıralı ad alır ("Proje 3"); gerçek ad asla takma ad olmaz.
import { basename } from 'node:path';
import { AYRILMIS_KURUM_KIMLIKLERI, type OfisYaml } from '@ofis/contracts';
import type { TakmaAdlar } from './kayitModu.js';

const AYRILMIS: ReadonlySet<string> = new Set(AYRILMIS_KURUM_KIMLIKLERI);

function alanAdi(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    const ad = new URL(url).hostname;
    return ad === 'localhost' || ad === '127.0.0.1' ? undefined : ad;
  } catch {
    return undefined;
  }
}

/**
 * Takma adlar varlık başına tekildir (D9 tersEsleme.ts:21): elle yazılmış takma ad önce ayrılır, otomatik
 * sıra numarası ayrılmış ya da kullanılmış adı atlar; aynı elle yazılmış ad ikinci varlığa " (2)" ekiyle
 * verilir. Böylece kayıt modunda geri gelen takma ad tek varlığa çözülür.
 */
function takmaAdUretici(veri: OfisYaml): { elle: (ad: string) => string; sirali: (onek: string) => string } {
  const ayrilmis = new Set<string>();
  for (const t of [veri.ofis.takmaAd, ...Object.values(veri.kurumlar).map((k) => k.takmaAd),
    ...Object.values(veri.projeler ?? {}).map((p) => p.takmaAd)]) {
    const temiz = t?.trim();
    if (temiz !== undefined && temiz.length > 0) ayrilmis.add(temiz);
  }
  const kullanilan = new Set<string>();
  const sayac = new Map<string, number>();
  return {
    elle(ad) {
      let aday = ad.trim();
      for (let sira = 2; kullanilan.has(aday); sira++) aday = `${ad.trim()} (${sira})`;
      kullanilan.add(aday);
      return aday;
    },
    sirali(onek) {
      let no = sayac.get(onek) ?? 0;
      let aday: string;
      do aday = `${onek} ${++no}`; while (ayrilmis.has(aday) || kullanilan.has(aday));
      sayac.set(onek, no);
      kullanilan.add(aday);
      return aday;
    },
  };
}

export function sozlukOlustur(veri: OfisYaml): TakmaAdlar {
  const sozluk: Record<string, string> = {};
  const ekle = (ad: string | undefined, takma: string): void => {
    const temiz = ad?.trim();
    if (temiz === undefined || temiz.length === 0 || temiz === takma) return;
    // İlk yazan kazanır: kurum adı ile aynı proje adı kurum takma adını korur.
    sozluk[temiz] ??= takma;
  };
  const uret = takmaAdUretici(veri);
  const takmaAdi = (elle: string | undefined, onek: string): string =>
    elle !== undefined && elle.trim().length > 0 ? uret.elle(elle) : uret.sirali(onek);

  ekle(veri.ofis.ad, uret.elle(veri.ofis.takmaAd ?? 'Ofis'));

  for (const [id, kurum] of Object.entries(veri.kurumlar)) {
    const takma = takmaAdi(kurum.takmaAd, 'Kurum');
    ekle(kurum.ad, takma);
    // Ayrılmış kimlikler ('kisisel', 'meanval') sıradan sözcük olarak da geçer; yalnız ad eşlenir.
    if (!AYRILMIS.has(id)) ekle(id, takma);
  }

  for (const [id, proje] of Object.entries(veri.projeler ?? {})) {
    const takma = takmaAdi(proje.takmaAd, 'Proje');
    ekle(id, takma);
    ekle(proje.ad, takma);
    if (proje.yol !== undefined) ekle(basename(proje.yol), takma);
    ekle(proje.canli?.coolify?.uygulama, takma);
    ekle(alanAdi(proje.canli?.url), takma);
    ekle(alanAdi(proje.canli?.demo), takma);
  }

  for (const panel of veri.ortamlar?.coolify ?? []) {
    const takma = uret.sirali('Panel');
    ekle(panel.id, takma);
    ekle(alanAdi(panel.url), takma);
  }
  return Object.freeze(sozluk);
}

/** Etkin yapılandırmanın sözlüğü; aynı nesne için önbellekli. Yapılandırma yoksa fırlatır (fail-closed). */
export function sozlukKaynagi(etkin: () => OfisYaml | null): () => TakmaAdlar {
  let son: { veri: OfisYaml; sozluk: TakmaAdlar } | null = null;
  return () => {
    const veri = etkin();
    if (veri === null) throw new Error('Etkin yapılandırma yok; kayıt modu sözlüğü kurulamaz');
    if (son?.veri !== veri) son = { veri, sozluk: sozlukOlustur(veri) };
    return son.sozluk;
  };
}
