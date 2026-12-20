// Gömülü Claude terminalinin canlı ekranı: satır açık, sayfa görünür ve Mac bağlıyken 2 sn'de bir ekran istenir;
// gelen ekran (yalnız bellek) düz metin gösterilir. Tuş düğmeleri seçim diyaloglarını (güven, onay) telefondan çözer.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { TerminalTusu } from '@ofis/mobil-protokol';
import { useSatirAcik } from '../bilesenler/AcilirSatir.js';
import { useAnlik, useIstemci } from '../bilesenler/CepBaglami.js';
import { yanitDurumu } from './MasaIsleri.js';

export const EKRAN_YOKLAMA_MS = 2000;
/** Tuştan sonra ekranın erken tazelenmesi (CLI yeniden çizsin). */
const TUS_SONRASI_MS = 400;

const TUSLAR: readonly { tus: TerminalTusu; etiket: string; ad?: string }[] = [
  { tus: 'yukari', etiket: '↑', ad: 'Yukarı' },
  { tus: 'asagi', etiket: '↓', ad: 'Aşağı' },
  { tus: 'sol', etiket: '←', ad: 'Sol' },
  { tus: 'sag', etiket: '→', ad: 'Sağ' },
  { tus: 'enter', etiket: 'Enter' },
  { tus: 'esc', etiket: 'Esc' },
  { tus: 'tab', etiket: 'Tab' },
  { tus: '1', etiket: '1' },
  { tus: '2', etiket: '2' },
  { tus: '3', etiket: '3' },
  { tus: 'ctrl-c', etiket: 'Ctrl-C' },
];

function useSayfaGorunur(): boolean {
  const [gorunur, setGorunur] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const f = (): void => setGorunur(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return gorunur;
}

export function TerminalEkrani(p: { termId: string }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const acik = useSatirAcik();
  const gorunur = useSayfaGorunur();
  const ekran = useSyncExternalStore(istemci.ekran.abone, () => istemci.ekran.al(p.termId));
  const [islemId, setIslemId] = useState<string | null>(null);
  const [hata, setHata] = useState(false);
  const pre = useRef<HTMLPreElement | null>(null);
  const bagli = a.baglanti === 'canli' && a.mac.cevrimici;
  const yoklar = acik && gorunur && bagli;

  useEffect(() => {
    if (!yoklar) return;
    const iste = (): void => { void istemci.terminalEkranIste(p.termId).catch(() => undefined); };
    iste();
    const id = setInterval(iste, EKRAN_YOKLAMA_MS);
    return () => clearInterval(id);
  }, [yoklar, istemci, p.termId]);

  // Yeni ekranda en alta kaydırılır (son çıktı ve diyalog altta).
  useLayoutEffect(() => {
    if (pre.current !== null) pre.current.scrollTop = pre.current.scrollHeight;
  }, [ekran]);

  async function bas(tus: TerminalTusu): Promise<void> {
    setHata(false);
    try {
      setIslemId(await istemci.terminalTus(p.termId, tus));
      setTimeout(() => { void istemci.terminalEkranIste(p.termId).catch(() => undefined); }, TUS_SONRASI_MS);
    } catch {
      setHata(true);
    }
  }

  const d = islemId === null ? null : yanitDurumu(a.islemler[islemId]);
  return (
    <section className="c-terminal" aria-label="Terminal ekranı">
      <pre ref={pre} className="c-terminal-ekran" tabIndex={0} aria-label="Terminal çıktısı">
        {ekran === undefined ? (bagli ? 'Ekran yükleniyor…' : 'Mac bağlı değil; ekran alınamıyor.') : ekran.satirlar.join('\n')}
      </pre>
      {ekran !== undefined && !bagli ? <span className="t-meta">Mac bağlı değil; son görülen ekran.</span> : null}
      <div className="c-terminal-tuslar" role="group" aria-label="Terminal tuşları">
        {TUSLAR.map((t) => (
          <button key={t.tus} type="button" className="c-dugme c-terminal-tus" aria-label={t.ad} disabled={!bagli} onClick={() => void bas(t.tus)}>
            {t.etiket}
          </button>
        ))}
      </div>
      {hata ? <span role="alert">Tuş gönderilemedi.</span> : null}
      {d === null ? null : <span className="t-meta" role="status">Tuş: {d}</span>}
    </section>
  );
}
