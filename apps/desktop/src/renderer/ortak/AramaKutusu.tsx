// Ekran başı arama kutusu: temizle düğmesi, Esc temizler, `/` başka alanda yazılmıyorken odaklar, sonuç sayısı canlı bölge.
import { useEffect, useId, useRef, type ReactElement } from 'react';

interface Props {
  deger: string;
  degisti: (yeni: string) => void;
  /** Erişilebilir ad ve yer tutucu (örn. "Projelerde ara"). */
  ad: string;
  /** Süzülmüş sonuç sayısı; arama açıkken duyurulur. */
  sonuc?: number | undefined;
  /** `/` kısayolu (ekran görünür değilken kapatın). */
  kisayol?: boolean;
}

function yaziAlaniMi(h: EventTarget | null): boolean {
  if (!(h instanceof HTMLElement)) return false;
  return h.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(h.tagName);
}

export function AramaKutusu({ deger, degisti, ad, sonuc, kisayol = true }: Props): ReactElement {
  const kimlik = useId();
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!kisayol) return undefined;
    const dinle = (e: KeyboardEvent): void => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || yaziAlaniMi(e.target)) return;
      const girdi = ref.current;
      // Gizli panelde (hidden sekme) odak çalınmaz.
      if (girdi === null || girdi.closest('[hidden]') !== null) return;
      e.preventDefault();
      girdi.focus();
    };
    document.addEventListener('keydown', dinle);
    return () => document.removeEventListener('keydown', dinle);
  }, [kisayol]);

  const dolu = deger.trim() !== '';
  return (
    <div className="arama-kutusu" role="search">
      <input
        ref={ref}
        id={`${kimlik}-ara`}
        type="search"
        value={deger}
        placeholder={kisayol ? `${ad} ( / )` : ad}
        aria-label={ad}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => degisti(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && deger !== '') { e.stopPropagation(); degisti(''); } }}
      />
      {dolu && <button type="button" className="kucuk ikincil" aria-label="Aramayı temizle" onClick={() => { degisti(''); ref.current?.focus(); }}>Temizle</button>}
      <span className="t-meta" aria-live="polite">
        {dolu && sonuc !== undefined ? (sonuc === 0 ? 'Eşleşen yok' : `${sonuc} sonuç`) : ''}
      </span>
    </div>
  );
}
