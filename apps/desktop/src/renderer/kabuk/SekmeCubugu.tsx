// İki satırlı sekme çubuğu: grup şeridi (roving odak, etkinleştirmeyle seçim) + seçili grubun ARIA sekmeleri.
import { useEffect, useRef, type KeyboardEvent, type ReactElement } from 'react';
import { Ikon } from '../tasarim/Ikon.js';
import { GRUPLAR, grupBul, grupSayisi, sekmeSayisi, sonrakiIndeks, type GrupId, type SekmeId, type SekmeSayaclari } from './sekmeler.js';

export interface SekmeCubuguProps {
  readonly sekme: SekmeId;
  readonly sayaclar: SekmeSayaclari;
  readonly sec: (id: SekmeId) => void;
}

function Sayac({ n, etiket }: { n: number; etiket: string }): ReactElement | null {
  if (n <= 0) return null;
  return <span className="t-rozet t-rozet-kucuk" data-ton="uyari" title={etiket}>{n}</span>;
}

export function SekmeCubugu({ sekme, sayaclar, sec }: SekmeCubuguProps): ReactElement {
  const aktifGrup = grupBul(sekme);
  // Gruba dönünce son bakılan sekme açılır.
  const sonSekme = useRef(new Map<GrupId, SekmeId>());
  const ustSatir = useRef<HTMLDivElement>(null);
  const sekmeSatiri = useRef<HTMLDivElement>(null);
  useEffect(() => { sonSekme.current.set(grupBul(sekme).id, sekme); }, [sekme]);
  // Seçili sekme/grup kaydırılabilir satırda görünür kalır (yalnız satır kayar).
  useEffect(() => {
    document.getElementById(`sekme-${sekme}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [sekme]);
  useEffect(() => {
    document.getElementById(`grup-${aktifGrup.id}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [aktifGrup.id]);

  function gruptaTus(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const s = sonrakiIndeks(e.key, i, GRUPLAR.length);
    if (s === null) return;
    e.preventDefault();
    const g = GRUPLAR[s];
    if (g !== undefined) document.getElementById(`grup-${g.id}`)?.focus();
  }

  function sekmeTusu(e: KeyboardEvent<HTMLButtonElement>) {
    const liste = aktifGrup.sekmeler;
    const s = sonrakiIndeks(e.key, liste.findIndex((x) => x.id === sekme), liste.length);
    const hedef = s === null ? undefined : liste[s];
    if (hedef === undefined) return;
    e.preventDefault();
    sec(hedef.id);
    document.getElementById(`sekme-${hedef.id}`)?.focus();
  }

  return (
    <div className="sekme-cubugu">
      <nav className="grup-seridi" aria-label="Panel grupları" ref={ustSatir}>
        {GRUPLAR.map((g, i) => (
          <button
            key={g.id}
            id={`grup-${g.id}`}
            type="button"
            className="grup-dugmesi"
            aria-current={g.id === aktifGrup.id ? 'true' : undefined}
            tabIndex={g.id === aktifGrup.id ? 0 : -1}
            onClick={() => sec(sonSekme.current.get(g.id) ?? g.sekmeler[0]?.id ?? sekme)}
            onKeyDown={(e) => gruptaTus(e, i)}
          >
            <Ikon ad={g.ikon} boyut={16} />
            {g.ad}
            <Sayac n={grupSayisi(g, sayaclar)} etiket="Bekleyen" />
          </button>
        ))}
      </nav>
      <div className={aktifGrup.sekmeler.length === 1 ? 'sekme-satiri tek' : 'sekme-satiri'} role="tablist" aria-label="Paneller" ref={sekmeSatiri}>
        {aktifGrup.sekmeler.map((s) => (
          <button
            key={s.id}
            id={`sekme-${s.id}`}
            type="button"
            role="tab"
            aria-selected={sekme === s.id}
            aria-controls={`panel-${s.id}`}
            tabIndex={sekme === s.id ? 0 : -1}
            onClick={() => sec(s.id)}
            onKeyDown={sekmeTusu}
          >
            {s.ad}
            <Sayac n={sekmeSayisi(sayaclar, s.id)} etiket="Bekleyen" />
          </button>
        ))}
      </div>
    </div>
  );
}
