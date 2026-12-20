import { useId, useState, type ReactNode } from 'react';

/**
 * Üzerine gelince, odaklanınca açılan ipucu. Chromium'da `interestfor` henüz yok ve bağımlılık eklenmez;
 * bu yüzden durum React'te tutulur: WCAG 1.4.13 (Esc ile kapanır, işaretçi ipucunun üstüne geçebilir, kalıcı).
 * Tetikleyici gerçek `<button>`; ipucu `aria-describedby` ile bağlanır (düğmenin kendi eylemi yok).
 */
export function Ipucu({ ad, tetik, children, sinif }: {
  /** Düğmenin erişilebilir adı (özet cümle). */
  ad: string;
  tetik: ReactNode;
  children: ReactNode;
  sinif?: string;
}) {
  const kimlik = useId();
  const [acik, setAcik] = useState(false);
  return (
    <span
      className={`ipucu-sarmal${sinif === undefined ? '' : ` ${sinif}`}`}
      onMouseEnter={() => setAcik(true)}
      onMouseLeave={() => setAcik(false)}
      onKeyDown={(e) => { if (e.key === 'Escape' && acik) { e.stopPropagation(); setAcik(false); } }}
    >
      <button
        type="button" className="ipucu-tetik" aria-label={ad} aria-describedby={kimlik}
        onFocus={() => setAcik(true)} onBlur={() => setAcik(false)}
      >{tetik}</button>
      <span id={kimlik} role="tooltip" className="ipucu-kutu" hidden={!acik}>{children}</span>
    </span>
  );
}
