// Proje kartının canlı karşılığı (plan §5.4): Canlıyı aç · Demoyu aç · Coolify'da aç ve mevcut Coolify gözlemi.
// Adresler host'un onaylı yapılandırmasından gelir; açma köprüde yalnız kimlik + türle yapılır (main/projeBaglanti.ts).
// Kayıt modunda adres, uygulama adı ve düğme çizilmez; yalnız sağlık durumu ve gözlem zamanı kalır.
import type { PanoBaglanti, PanoBaglantiEngeli, PanoBaglantiTuru, PanoCanli, PanoCoolify } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';

const AC: Record<PanoBaglantiTuru, string> = { canli: 'Canlıyı aç', demo: 'Demoyu aç', coolify: 'Coolify’da aç' };
const AD: Record<PanoBaglantiTuru, string> = { canli: 'Canlı', demo: 'Demo', coolify: 'Coolify' };
const ENGEL: Record<PanoBaglantiEngeli, string> = {
  kayit_modu: 'kayıt modunda gizli',
  https_degil: 'yalnız https adresi açılır',
  panel_yok: 'Coolify paneli tanımlı değil',
  gozlenmedi: 'Coolify henüz gözlenmedi',
  bulunamadi: 'eşli uygulama panelde bulunamadı',
  belirsiz: 'aynı adlı birden çok uygulama var; hedef tahmin edilmedi, ofis.yaml’da uuid belirtin',
};
const UYGULAMA: Record<NonNullable<PanoCoolify['durum']>, string> = {
  running: 'Çalışıyor', exited: 'Sonlandı', degraded: 'Kısıtlı çalışıyor', restarting: 'Yeniden başlıyor',
  starting: 'Başlıyor', stopped: 'Durdu', unknown: 'Bilinmiyor',
};
const SAGLIK: Record<NonNullable<PanoCoolify['saglik']>, string> = {
  saglikli: 'Sağlıklı', sagliksiz: 'Sağlıksız', healthcheck_yok: 'Sağlık denetimi yok', bilinmiyor: 'Sağlık bilinmiyor',
};

function adres(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** Sağlık satırı: eşleşme yoksa nedeni; varsa durum, sağlık ve gözlem zamanı. */
export function coolifyMetni(c: PanoCoolify, gizli: boolean): string {
  if (c.esleme !== 'eslesti') return `Coolify · ${ENGEL[c.esleme]}`;
  const parcalar = ['Coolify'];
  if (!gizli && c.uygulamaAd !== null) parcalar.push(c.uygulamaAd);
  if (c.durum !== null) parcalar.push(UYGULAMA[c.durum]);
  if (c.saglik !== null) parcalar.push(SAGLIK[c.saglik]);
  return parcalar.join(' · ');
}

function engelMetni(b: PanoBaglanti, gizli: boolean): string {
  const a = gizli ? null : adres(b.url) ?? b.url;
  return `${AD[b.tur]}${a === null ? '' : ` · ${a}`} · ${b.engel === null ? '' : ENGEL[b.engel]}`;
}

export function CanliSatiri({ canli, ad, gizli, mesgul, ac }: {
  canli: PanoCanli;
  ad: string;
  gizli: boolean;
  mesgul: boolean;
  ac(tur: PanoBaglantiTuru): void;
}) {
  const c = canli.coolify;
  const acilir = gizli ? [] : canli.baglantilar.filter(b => b.engel === null && b.url !== null);
  // Coolify eşleşme nedeni sağlık satırında yazılır; aynı neden bağlantı satırında tekrarlanmaz.
  const engelli = gizli ? [] : canli.baglantilar.filter(b => b.engel !== null && !(b.tur === 'coolify' && b.engel === c?.esleme));
  return (
    <div className="pano-canli" aria-label={`${ad} · Canlı karşılık`} role="group">
      {c !== null && <p className="ipucu" data-esleme={c.esleme}>
        {coolifyMetni(c, gizli)}
        {c.observedAt !== null && <> · gözlem <time dateTime={new Date(c.observedAt).toISOString()}>{zamanMetni(c.observedAt)}</time></>}
        {c.stale && ' · eski'}
      </p>}
      {engelli.map(b => <p key={b.tur} className="ipucu">{engelMetni(b, gizli)}</p>)}
      {acilir.length > 0 && <div className="pano-rozetler">
        {acilir.map(b => <button key={b.tur} type="button" className="kucuk ikincil" disabled={mesgul}
          aria-label={`${ad} · ${AC[b.tur]}`} title={adres(b.url) ?? undefined} onClick={() => ac(b.tur)}>
          {AC[b.tur]}{b.tur !== 'coolify' && adres(b.url) !== null && <span className="ipucu"> · {adres(b.url)}</span>}
        </button>)}
      </div>}
    </div>
  );
}
