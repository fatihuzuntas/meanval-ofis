import { useRef, useState } from 'react';
import { IlanDurumSonucuSemasi, IlanErteleSonucuSemasi, IlanSurenSemasi, type IlanDurumSonucu, type IlanErteleParams } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { ILAN_YENILEYEN_OLAYLAR, ilanHatasiSessizMi, ilanTerminalSekmesi } from '../sekmeler/Kisisel/ilanGosterim.js';
import { useOlayTetigi } from '../sekmeler/composer/kadroTazele.js';
import type { TerminalSekmesi } from '../sekmeler/terminal/TerminalPaneli.js';
import './serit.css';

type TerminalAc = (sekme: TerminalSekmesi) => void;

export function IlanSeridi({ bagli, onTerminal }: { bagli: boolean; onTerminal: TerminalAc }) {
  const { kayitModu, modDogrulandi } = useOfis();
  if (!bagli || kayitModu || modDogrulandi === false) return null;
  return <IlanSeridiIcerigi onTerminal={onTerminal} />;
}

function IlanSeridiIcerigi({ onTerminal }: { onTerminal: TerminalAc }) {
  const { istemci, olaylar } = useOfis();
  const tetik = useOlayTetigi(olaylar, ILAN_YENILEYEN_OLAYLAR);
  const durum = useVeri(() => istemci.cagir('ilan.durum', {}, IlanDurumSonucuSemasi), `ilan-seridi-${tetik}`);
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const [gizlenen, setGizlenen] = useState<IlanDurumSonucu | null>(null);
  const islemKilidi = useRef(false);
  const veri = durum.veri;
  if (veri === null || !veri.etkin || !veri.vadesiGeldi || veri.suren !== null || durum.hata !== null || gizlenen === veri) return null;

  const pasif = mesgul || durum.yukleniyor;
  async function islemYap(eylem: 'baslat' | IlanErteleParams['kip']) {
    if (pasif || islemKilidi.current) return;
    islemKilidi.current = true;
    setMesgul(true);
    setHata(null);
    try {
      const s = eylem === 'baslat'
        ? await istemci.cagir('ilan.baslat', {}, IlanSurenSemasi)
        : await istemci.cagir('ilan.ertele', { kip: eylem }, IlanErteleSonucuSemasi);
      if (s === null) return;
      if (!s.ok && ilanHatasiSessizMi(s.kod)) {
        setGizlenen(veri);
        return;
      }
      if (s.ok) {
        if ('termId' in s.veri) {
          setGizlenen(veri);
          onTerminal(ilanTerminalSekmesi(s.veri));
        } else if (!s.veri.vadesiGeldi) setGizlenen(veri);
      } else setHata(hataMetni(s));
      durum.yenile();
    } finally {
      islemKilidi.current = false;
      setMesgul(false);
    }
  }

  return (
    <section className="kserit" aria-label="İş taraması hatırlatması">
      <div className="kserit-satir">
        <h3 className="kserit-metin">İş taraması başlayalım mı?</h3>
        <div className="kserit-eylem">
          <button type="button" className="kucuk" disabled={pasif} onClick={() => void islemYap('baslat')}>Başlat</button>
          <button type="button" className="ikincil kucuk" disabled={pasif} onClick={() => void islemYap('sonra')}>Sonra</button>
          <button type="button" className="ikincil kucuk" disabled={pasif} onClick={() => void islemYap('atla')}>Bu turu atla</button>
        </div>
      </div>
      {hata !== null && <p className="hata" role="alert">{hata}</p>}
    </section>
  );
}
