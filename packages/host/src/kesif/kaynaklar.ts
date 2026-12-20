// Keşif adayları (saf): elle liste, proje kaydı (`canli.url`/`canli.demo`), Coolify FQDN ve Showcase
// hizmetleri kayıtlı alana göre gruplanır. Otomatik kaynaklar saklanmaz; her okumada yeniden hesaplanır.
import {
  KESIF_ALAN_AZAMI, OrtamKimligiSemasi, type KesifKaynagi, type OfisYaml,
} from '@ofis/contracts';
import { alanAdiNormalize, kayitliAlan } from './alanAdi.js';

export const ALAN_BASINA_FQDN = 32;
const KAYNAK_SIRASI: readonly KesifKaynagi[] = ['elle', 'proje', 'coolify', 'showcase'];

export interface KesifAdayi {
  alan: string;
  /** Kayıtlı alanın kendisi önce, sonra alt adlar (alfabetik). */
  fqdnler: string[];
  kaynaklar: KesifKaynagi[];
  kurumIdler: string[];
  kayitBitisGun: string | null;
}

export interface CoolifyKaynagi {
  kurumId: string;
  uygulamalar: ReadonlyArray<{ fqdn: readonly string[] }>;
}

export interface ShowcaseKaynagi {
  alanAdi: string | null;
  domainBitisTarihi: string | null;
}

export interface AdayGirdisi {
  etkin: OfisYaml | null;
  coolify: readonly CoolifyKaynagi[];
  showcase?: readonly ShowcaseKaynagi[];
  elle: readonly string[];
}

interface Birikim {
  fqdnler: Set<string>;
  kaynaklar: Set<KesifKaynagi>;
  kurumlar: Set<string>;
  kayitBitisGun: string | null;
}

export function adaylariTopla(g: AdayGirdisi): KesifAdayi[] {
  const gruplar = new Map<string, Birikim>();
  const ekle = (ham: string, kaynak: KesifKaynagi, kurum: string | null, bitis: string | null = null): void => {
    const fqdn = alanAdiNormalize(ham);
    const alan = fqdn === null ? null : kayitliAlan(fqdn);
    if (fqdn === null || alan === null) return;
    let b = gruplar.get(alan);
    if (b === undefined) {
      b = { fqdnler: new Set(), kaynaklar: new Set(), kurumlar: new Set(), kayitBitisGun: null };
      gruplar.set(alan, b);
    }
    b.fqdnler.add(fqdn);
    b.kaynaklar.add(kaynak);
    if (kurum !== null && OrtamKimligiSemasi.safeParse(kurum).success) b.kurumlar.add(kurum);
    if (bitis !== null && (b.kayitBitisGun === null || bitis < b.kayitBitisGun)) b.kayitBitisGun = bitis;
  };
  for (const alan of g.elle) ekle(alan, 'elle', null);
  for (const proje of Object.values(g.etkin?.projeler ?? {})) {
    for (const url of [proje.canli?.url, proje.canli?.demo]) if (url !== undefined) ekle(url, 'proje', proje.kurum);
  }
  for (const panel of g.coolify) {
    for (const uygulama of panel.uygulamalar) for (const fqdn of uygulama.fqdn) ekle(fqdn, 'coolify', panel.kurumId);
  }
  for (const h of g.showcase ?? []) if (h.alanAdi !== null) ekle(h.alanAdi, 'showcase', null, h.domainBitisTarihi);

  // Sınır aşılırsa önce elle izlenenler kalır (elle tavanı alan tavanından küçük); çıktı alfabetik.
  const alfabetik = ([x]: [string, Birikim], [y]: [string, Birikim]): number => (x < y ? -1 : x > y ? 1 : 0);
  const hepsi = [...gruplar.entries()].sort(alfabetik);
  const elle = hepsi.filter(([, b]) => b.kaynaklar.has('elle'));
  const diger = hepsi.filter(([, b]) => !b.kaynaklar.has('elle'));
  return [...elle, ...diger]
    .slice(0, KESIF_ALAN_AZAMI)
    .sort(alfabetik)
    .map(([alan, b]) => ({
      alan,
      fqdnler: [alan, ...[...b.fqdnler].filter((f) => f !== alan).sort()].slice(0, ALAN_BASINA_FQDN),
      kaynaklar: KAYNAK_SIRASI.filter((k) => b.kaynaklar.has(k)),
      kurumIdler: [...b.kurumlar].sort(),
      kayitBitisGun: b.kayitBitisGun,
    }));
}
