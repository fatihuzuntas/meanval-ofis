// Terminali telefondan sonlandırma (terminal.kapat, masaüstü kapatmasıyla aynı yol): iki adımlı düğme, confirm() yok.
// İlk dokunuş 4 sn "Emin misin?" hâline geçer; ikinci dokunuş gönderir. Oturum sonra Yanıtla ile sürer.
import { useEffect, useState, type ReactElement } from 'react';
import { useAnlik, useIstemci } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { yanitDurumu } from './MasaIsleri.js';

export const SONLANDIR_ONAY_MS = 4000;

export function TerminalSonlandir(p: { termId: string }): ReactElement {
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
    const id = setTimeout(() => setOnay(false), SONLANDIR_ONAY_MS);
    return () => clearTimeout(id);
  }, [onay]);

  async function dokun(): Promise<void> {
    if (!onay) { setOnay(true); return; }
    if (gonderiliyor) return;
    setOnay(false);
    setGonderiliyor(true);
    setHata(false);
    try {
      setIslemId(await istemci.terminalKapat(p.termId));
    } catch {
      setHata(true);
    } finally {
      setGonderiliyor(false);
    }
  }

  return (
    <div className="c-eylemler">
      <button type="button" className={onay ? 'c-dugme c-dugme-tehlike' : 'c-dugme'} disabled={gonderiliyor || bekliyor} onClick={() => void dokun()}>
        <Ikon ad="cop" /> {onay ? 'Emin misin? Sonlandır' : 'Sonlandır'}
      </button>
      {durum === null ? null : <span className="t-meta" role="status">Sonlandırma: {durum}</span>}
      {hata ? <span role="alert">İstek gönderilemedi.</span> : null}
    </div>
  );
}
