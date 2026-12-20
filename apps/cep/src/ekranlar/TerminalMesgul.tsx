// Terminal satırında gerçek durum satırları, teslim uyarısı ve iki adımlı "Kes ve işlet" (host tek Esc).
import { useEffect, useState, type ReactElement } from 'react';
import type { TerminalIsi } from '@ofis/mobil-protokol';
import { useAnlik, useIstemci, useSimdi } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Serit } from '../bilesenler/Rozet.js';
import { KES_ONAY_MS, kesKosulu, kesOnerilir, mesgulSatirlari, terminalCanli } from '../cekirdek/terminalMesgul.js';
import { yanitDurumu } from './MasaIsleri.js';

function KesVeIslet(p: { t: TerminalIsi }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const [onay, setOnay] = useState(false);
  const [islemId, setIslemId] = useState<string | null>(null);
  const [hata, setHata] = useState(false);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const kayit = islemId === null ? undefined : a.islemler[islemId];
  const bekliyor = kayit?.durum === 'gonderiliyor' || kayit?.durum === 'rolede';
  const durum = yanitDurumu(kayit);
  useEffect(() => {
    if (!onay) return;
    const id = setTimeout(() => setOnay(false), KES_ONAY_MS);
    return () => clearTimeout(id);
  }, [onay]);
  async function dokun(): Promise<void> {
    if (!onay) { setOnay(true); return; }
    if (gonderiliyor) return;
    setOnay(false);
    setGonderiliyor(true);
    setHata(false);
    try {
      // Koşul dokunuş anındaki satırdan: Mac tur değiştiyse kesmez.
      setIslemId(await istemci.isDurdur(p.t.termId, undefined, kesKosulu(p.t)));
    } catch {
      setHata(true);
    } finally {
      setGonderiliyor(false);
    }
  }
  return (
    <>
      <Serit ton="uyari">Mesajın sırada bekliyor. Kesersen Claude şu anki işi bırakır ve sıradaki mesajı işler.</Serit>
      <div className="c-eylemler">
        <button type="button" className={onay ? 'c-dugme c-dugme-tehlike' : 'c-dugme'} disabled={gonderiliyor || bekliyor} onClick={() => void dokun()}>
          <Ikon ad="carpi" /> {onay ? 'Emin misin? Kes ve işlet' : 'Kes ve işlet'}
        </button>
        {durum === null ? null : <span className="t-meta" role="status">Kesme: {durum}</span>}
        {hata ? <span role="alert">İstek gönderilemedi.</span> : null}
      </div>
    </>
  );
}

export function TerminalMesgul(p: { t: TerminalIsi }): ReactElement | null {
  const a = useAnlik();
  const simdi = useSimdi(30_000);
  const t = p.t;
  if (t.gizli || !terminalCanli(t)) return null;
  return (
    <>
      {mesgulSatirlari(t, simdi).map((m) => <p key={m} className="t-meta">{m}</p>)}
      {t.teslimSorunu === true && t.durum === 'yanitBekliyor' ? <Serit ton="uyari" rol="alert">Claude mesajı almadı, ekrana bak.</Serit> : null}
      {kesOnerilir(t, simdi) && !a.kayit.acik ? <KesVeIslet t={t} /> : null}
    </>
  );
}
