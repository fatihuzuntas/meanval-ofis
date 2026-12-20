// Görevler: masaüstü terminalleri, masaüstü işleri ve telefondan verilen işler tek listede, güne göre
// (Bugün, Dün · gün adı, haftanın günü, eskisi tarihle). Gün son güncellemeden; süren iş hep Bugün'de.
import { useEffect, useState, type ReactElement } from 'react';
import type { MasaIsi, TerminalIsi } from '@ofis/mobil-protokol';
import { SON_DURUMLAR, type IsKarti } from '../cekirdek/durum.js';
import { gunlereBol } from '../cekirdek/gunGruplari.js';
import { terminalCanli } from '../cekirdek/terminalMesgul.js';
import { useAnlik, useGezinme, useIstemci } from '../bilesenler/CepBaglami.js';
import { AcilirGrup } from '../bilesenler/AcilirSatir.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { EkranBasligi } from '../bilesenler/Kabuk.js';
import { KotaOzeti } from '../bilesenler/KotaOzeti.js';
import { IsKartiGorunumu } from './IsKarti.js';
import { MasaKarti, MASA_SON } from './MasaIsleri.js';
import { TerminalSatiri } from './TerminalSatirlari.js';

type Oge =
  | { tur: 'terminal'; id: string; zaman: number; suruyor: boolean; t: TerminalIsi }
  | { tur: 'masa'; id: string; zaman: number; suruyor: boolean; is: MasaIsi }
  | { tur: 'telefon'; id: string; zaman: number; suruyor: boolean; k: IsKarti };

const TUR_SIRASI: Readonly<Record<Oge['tur'], number>> = { terminal: 0, masa: 1, telefon: 2 };

/** Derin bağlantı odağı: kartı görünüme kaydırır ve kısa süre vurgular; hedef yoksa (liste geldikten sonra) vazgeçer. */
function useOdak(): string | null {
  const a = useAnlik();
  const { odakGorev, odakTemizle } = useGezinme();
  const [vurgu, setVurgu] = useState<string | null>(null);
  useEffect(() => {
    if (odakGorev == null) return;
    const el = Array.from(document.querySelectorAll<HTMLElement>('[data-gorev-id]')).find((x) => x.dataset.gorevId === odakGorev);
    if (el === undefined && a.masa.liste === null) return;
    odakTemizle?.();
    if (el === undefined) return;
    const azalt = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: azalt ? 'auto' : 'smooth' });
    setVurgu(odakGorev);
  }, [odakGorev, odakTemizle, a.masa.liste, a.isler]);
  useEffect(() => {
    if (vurgu === null) return;
    const id = setTimeout(() => setVurgu(null), 2500);
    return () => clearTimeout(id);
  }, [vurgu]);
  return vurgu;
}


function OgeGorunumu(p: { o: Oge; vurgu: string | null }): ReactElement {
  const { o, vurgu } = p;
  if (o.tur === 'terminal') return <TerminalSatiri t={o.t} vurgu={vurgu} />;
  if (o.tur === 'masa') return <MasaKarti is={o.is} vurgu={vurgu === o.is.gorevId} />;
  return <IsKartiGorunumu k={o.k} vurgu={vurgu !== null && o.k.gorevId === vurgu} />;
}

/** Bitmiş telefon işlerini telefondaki listeden toplu kaldırır (Mac'teki kayıt kalır). */
function BitenleriTemizle(p: { isler: readonly IsKarti[] }): ReactElement {
  const istemci = useIstemci();
  const [onay, setOnay] = useState(false);
  return (
    <div className="c-eylemler">
      {onay ? (
        <>
          <button type="button" className="c-dugme c-dugme-tehlike" onClick={() => void istemci.isKartlariniKaldir(p.isler.map((k) => k.islemId)).then(() => setOnay(false))}>
            <Ikon ad="carpi" /> Evet, {p.isler.length} işi kaldır
          </button>
          <button type="button" className="c-dugme" onClick={() => setOnay(false)}>Vazgeç</button>
        </>
      ) : (
        <button type="button" className="c-dugme" onClick={() => setOnay(true)}>
          <Ikon ad="carpi" /> Bitenleri temizle ({p.isler.length})
        </button>
      )}
      <span className="t-meta">Telefondan verilen bitmiş işler yalnız telefondaki listeden kalkar.</span>
    </div>
  );
}

export function Gorevler(): ReactElement {
  const a = useAnlik();
  const { git } = useGezinme();
  const vurgu = useOdak();
  const terminaller = a.masa.liste?.terminaller ?? [];
  // Terminal satırıyla eşleşen iş kartı ayrıca çizilmez (satır vurgulanır).
  const termIdler = new Set(terminaller.map((t) => t.termId));
  const telIsleri = a.isler.filter((k) => k.gorevId === undefined || !termIdler.has(k.gorevId));
  const ogeler: Oge[] = [
    ...terminaller.map((t): Oge => ({ tur: 'terminal', id: t.termId, zaman: t.guncellendi, suruyor: terminalCanli(t), t })),
    ...(a.masa.liste?.isler ?? []).map((is): Oge => ({ tur: 'masa', id: is.gorevId, zaman: is.guncellendi, suruyor: !MASA_SON.has(is.asama), is })),
    ...telIsleri.map((k): Oge => ({ tur: 'telefon', id: k.islemId, zaman: k.guncellendi, suruyor: !SON_DURUMLAR.has(k.durum), k })),
  ].sort((x, y) => Number(y.suruyor) - Number(x.suruyor) || TUR_SIRASI[x.tur] - TUR_SIRASI[y.tur] || y.zaman - x.zaman);
  const gunler = gunlereBol(ogeler, (o) => o.zaman, Date.now(), (o) => o.suruyor);
  const biten = telIsleri.filter((k) => SON_DURUMLAR.has(k.durum));
  const vurguluMu = (o: Oge) => vurgu !== null && (o.tur === 'terminal' ? o.t.termId : o.tur === 'masa' ? o.is.gorevId : o.k.gorevId) === vurgu;
  return (
    <AcilirGrup>
    <div className="c-ekran">
      <EkranBasligi baslik="Görevler">
        <button type="button" className="c-dugme" onClick={() => git('isver')}>
          <Ikon ad="gonder" /> Yeni iş
        </button>
      </EkranBasligi>
      <KotaOzeti />
      {ogeler.length === 0 ? <p className="t-bos">Görev yok.</p> : null}
      {gunler.map((g, i) => (
        <details key={g.gun} className="t-acilir c-gun" open={i === 0 || g.ogeler.some(vurguluMu)}>
          <summary className="c-gun-baslik">{g.etiket} ({g.ogeler.length})</summary>
          <ul className="c-kartlar">
            {g.ogeler.map((o) => (
              <li key={`${o.tur}:${o.id}`}>
                <OgeGorunumu o={o} vurgu={vurgu} />
              </li>
            ))}
          </ul>
        </details>
      ))}
      {biten.length === 0 ? null : <BitenleriTemizle isler={biten} />}
    </div>
    </AcilirGrup>
  );
}
