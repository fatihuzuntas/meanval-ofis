// Proje kartının canlı satırı (plan §5.4): canlı/demo adresi ve Coolify paneli yalnız onaylı YAML'dan;
// sağlık yalnız mevcut Coolify gözleminden (snapshot okuması, ağ yok). Kayıt modunda adres ve ad taşınmaz.
import type {
  CoolifyPaneli, OfisYaml, PanoBaglanti, PanoBaglantiEngeli, PanoCanli, PanoCoolify, ProjeTanimi,
} from '@ofis/contracts';
import { coolifyUygulamasiEsle, type CoolifyEslemesi } from '../simdi/coolifyEsleme.js';

/** Yalnız kimlik bilgisi taşımayan https adresi açılabilir; dönen değer normalize edilmiş adrestir. */
export function acilabilirUrl(ham: string | undefined): string | null {
  if (ham === undefined) return null;
  try {
    const u = new URL(ham);
    return u.protocol === 'https:' && u.hostname.length > 0 && u.username === '' && u.password === '' ? u.href : null;
  } catch {
    return null;
  }
}

/** Açılamayan adres yalnız bilgi için gösterilir; kimlik bilgisi taşıyorsa hiç taşınmaz. */
function gosterilebilirUrl(ham: string): string | null {
  try {
    const u = new URL(ham);
    return u.username === '' && u.password === '' ? u.href : null;
  } catch {
    return null;
  }
}

function adresBaglantisi(tur: 'canli' | 'demo', ham: string, gizli: boolean): PanoBaglanti {
  if (gizli) return { tur, url: null, engel: 'kayit_modu' };
  const url = acilabilirUrl(ham);
  return { tur, url: url ?? gosterilebilirUrl(ham), engel: url === null ? 'https_degil' : null };
}

function coolifyGorunumu(e: CoolifyEslemesi, gizli: boolean): PanoCoolify {
  const panel = 'panel' in e ? e.panel : null;
  const uygulama = e.esleme === 'eslesti' ? e.uygulama : null;
  return {
    esleme: e.esleme, uygulamaAd: gizli ? null : (uygulama?.ad ?? null), durum: uygulama?.durum ?? null,
    saglik: uygulama?.saglik ?? null, observedAt: panel?.observedAt ?? null, stale: panel?.stale ?? false,
  };
}

export function canliKur(
  proje: ProjeTanimi, ayar: OfisYaml | null, paneller: readonly CoolifyPaneli[] | null, gizli: boolean,
): PanoCanli | null {
  const canli = proje.canli;
  if (canli === undefined) return null;
  const baglantilar: PanoBaglanti[] = [];
  if (canli.url !== undefined) baglantilar.push(adresBaglantisi('canli', canli.url, gizli));
  if (canli.demo !== undefined) baglantilar.push(adresBaglantisi('demo', canli.demo, gizli));
  const hedef = canli.coolify;
  if (hedef === undefined) return baglantilar.length === 0 ? null : { baglantilar, coolify: null };
  const panelAyari = ayar?.ortamlar?.coolify?.find(p => p.id === hedef.panel && p.kurum === proje.kurum);
  const esleme: CoolifyEslemesi = panelAyari === undefined ? { esleme: 'panel_yok' }
    : paneller === null ? { esleme: 'gozlenmedi', panel: null } : coolifyUygulamasiEsle(paneller, proje.kurum, hedef);
  const panelUrl = acilabilirUrl(panelAyari?.url);
  const engel: PanoBaglantiEngeli | null = gizli ? 'kayit_modu'
    : esleme.esleme !== 'eslesti' ? esleme.esleme : panelUrl === null ? 'https_degil' : null;
  baglantilar.push({ tur: 'coolify', url: engel === null ? panelUrl : null, engel });
  return { baglantilar, coolify: coolifyGorunumu(esleme, gizli) };
}
