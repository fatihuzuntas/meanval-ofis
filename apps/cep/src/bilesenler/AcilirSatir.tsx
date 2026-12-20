// Açılır satır: tek satırlık özet (rozet + kırpılmış başlık); dokununca yerinde ayrıntı açılır.
// Aynı AcilirGrup içinde tek satır açık kalır; grup yoksa satır kendi durumunu tutar. Düğme aria-expanded taşır.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';

interface GrupDegeri {
  acik: string | null;
  ac: (id: string | null) => void;
  /** Hiçbir satır açık değilse bunu aç (dikkat isteyen satırın varsayılan açılışı). */
  bosnaAc: (id: string) => void;
}

const GrupBaglami = createContext<GrupDegeri | null>(null);
/** Satır gövdesi açık mı (satır dışında hep açık sayılır); kapalı satırdaki bileşen yoklama yapmasın diye. */
const AcikBaglami = createContext(true);

export function useSatirAcik(): boolean {
  return useContext(AcikBaglami);
}

export function AcilirGrup(p: { children: ReactNode }): ReactElement {
  const [acik, setAcik] = useState<string | null>(null);
  const bosnaAc = useCallback((id: string) => setAcik((o) => o ?? id), []);
  const deger = useMemo<GrupDegeri>(() => ({ acik, ac: setAcik, bosnaAc }), [acik, bosnaAc]);
  return <GrupBaglami.Provider value={deger}>{p.children}</GrupBaglami.Provider>;
}

export interface AcilirSatirProps {
  /** Grup içinde benzersiz kimlik (görev/terminal kimliği). */
  kimlik: string;
  /** Özet satırındaki rozet. */
  ozet: ReactNode;
  /** Tek satıra kırpılan başlık (h3 içindeki düğmede). */
  baslik: string;
  children: ReactNode;
  /** Dikkat isteyen satır (onay/yanıt bekliyor): vurgulanır, hiçbiri açık değilse açık gelir. */
  dikkat?: boolean;
  /** Derin bağla odaklanan satır: açılır ve görünür alana kayar. */
  odak?: boolean;
  /** Kök öğeye eklenen veri öznitelikleri (data-gorev-id vb.). */
  kok?: Record<string, string | undefined>;
  ad?: string;
}

export function AcilirSatir(p: AcilirSatirProps): ReactElement {
  const grup = useContext(GrupBaglami);
  const [yerel, setYerel] = useState(false);
  const govdeKimligi = useId();
  const kokRef = useRef<HTMLElement | null>(null);
  const dikkatIsledi = useRef(false);
  const acik = grup === null ? yerel : grup.acik === p.kimlik;
  const grupAc = grup?.ac;
  const bosnaAc = grup?.bosnaAc;
  const ayarla = useCallback(
    (deger: boolean) => {
      if (grupAc === undefined) setYerel(deger);
      else grupAc(deger ? p.kimlik : null);
    },
    [grupAc, p.kimlik],
  );
  // Dikkat isteyen satır ilk görüldüğünde açık gelir; kullanıcı kapattıysa yeniden açılmaz.
  useEffect(() => {
    if (p.dikkat !== true || dikkatIsledi.current) return;
    dikkatIsledi.current = true;
    if (bosnaAc === undefined) setYerel(true);
    else bosnaAc(p.kimlik);
  }, [p.dikkat, p.kimlik, bosnaAc]);
  useEffect(() => {
    if (p.odak === true) ayarla(true);
  }, [p.odak, ayarla]);
  useEffect(() => {
    if (p.odak !== true || !acik) return;
    const azalt = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof kokRef.current?.scrollIntoView === 'function') kokRef.current.scrollIntoView({ block: 'nearest', behavior: azalt ? 'auto' : 'smooth' });
  }, [p.odak, acik]);
  return (
    <article ref={kokRef} className="c-kart c-acilir" data-acik={String(acik)} data-dikkat={p.dikkat === true ? 'evet' : undefined} {...p.kok}>
      <h3 className="c-acilir-h">
        <button type="button" className="c-acilir-ust" aria-expanded={acik} aria-controls={govdeKimligi} onClick={() => ayarla(!acik)}>
          <span className="c-acilir-ozet">
            {p.ozet}
            <span className="c-acilir-baslik">{p.baslik}</span>
          </span>
          <span className="c-acilir-ok" aria-hidden="true" />
        </button>
      </h3>
      {/* Kapalıyken de DOM'da kalır: yazılmış taslak ve bekleyen işlem durumu satır değişince silinmez. */}
      <div id={govdeKimligi} className="c-acilir-govde" role="group" aria-label={p.ad} hidden={!acik}>
        <AcikBaglami.Provider value={acik}>{p.children}</AcikBaglami.Provider>
      </div>
    </article>
  );
}
