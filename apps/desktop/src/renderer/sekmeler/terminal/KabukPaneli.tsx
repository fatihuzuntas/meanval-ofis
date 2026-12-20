// Düz zsh kabuğu paneli: TerminalPaneli'nin yalın hali (xterm + bağlantı + kayıt perdesi + durum).
// RC, Sürdür, görsel ek ve sürükle-bırak yok; Shift+Enter satır sonu (\r) gönderir.
import { useEffect, useRef, useState } from 'react';
import { useOfis } from '../../durum/baglam.js';
import { girisOlaylariniBagla, TerminalBaglantisi, type TerminalPanelDurumu, type XtermYuzeyi } from './xtermBagla.js';
import { xtermKur } from './xtermKur.js';
import { hedefAdi, paneliBelgeyeBagla, usePanelKaynagi, type YuzeyKurucu } from './TerminalPaneli.js';
import type { KabukSekmesi } from './kabukSekmeleri.js';
import './terminal.css';

export interface KabukPaneliOzellikleri {
  sekme: KabukSekmesi;
  /** Panel ekranda mı (sekme seçili ve görünüm açık). */
  gorunur: boolean;
  odak: number;
  /** Kabuk bitince: aynı hedefte yeni kabuk açıp sekmenin yerine koyar. */
  yenidenAc(): void;
  /** Test kancası: gerçek xterm yerine sahte yüzey. */
  yuzeyKur?: YuzeyKurucu;
}

export function KabukPaneli({ sekme, gorunur, odak, yenidenAc, yuzeyKur = xtermKur }: KabukPaneliOzellikleri) {
  const { istemci, kayitModu, modDogrulandi } = useOfis();
  const gizli = kayitModu || modDogrulandi === false;
  const gizliRef = useRef(gizli);
  gizliRef.current = gizli;
  const kaynak = usePanelKaynagi(gorunur, gizli);
  const kap = useRef<HTMLDivElement>(null);
  const baglanti = useRef<TerminalBaglantisi | null>(null);
  const yuzey = useRef<XtermYuzeyi | null>(null);
  const [durum, setDurum] = useState<TerminalPanelDurumu>('canli');
  const [cikisKodu, setCikisKodu] = useState<number>();
  const [eksik, setEksik] = useState(false);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [kanalYok, setKanalYok] = useState(false);
  const { termId } = sekme;

  // Kurulum: xterm + bağlantı + itme çerçeveleri + boyut. Bağlantı perdeli başlar.
  useEffect(() => {
    const el = kap.current;
    if (el === null) return;
    let b: TerminalBaglantisi | null = null;
    // Kabukta Shift+Enter Claude'un "\x1b\r"ı değil düz satır sonu gönderir.
    const y = yuzeyKur(el, () => b?.girdi('\r'), kaynak.current.secenek);
    b = new TerminalBaglantisi({
      termId, yuzey: y, istemci, eksikDegisti: setEksik, bildir: setMesaj,
      durumDegisti: (d, kod) => { setDurum(d); setCikisKodu(kod); },
    });
    const bag = b;
    baglanti.current = bag;
    yuzey.current = y;
    const girdiCik = y.girdiDinle((v) => bag.girdi(v));
    const dinle = window.ofis.terminalDinle;
    setKanalYok(dinle === undefined);
    const cerceveCik = dinle?.((c) => {
      if (c.termId !== termId) return;
      // Eski kayıt modu revizyonunun çerçevesi atılır.
      if (c.modRev !== undefined && !istemci.kabulEt(c.modRev)) return;
      bag.cerceve(c);
    });
    // Bırakılan dosya ve görsel tırnaklı yol olarak yapışır (kabukta açılan claude görsel yolunu tanır).
    const olayCik = girisOlaylariniBagla(el, bag, window.ofis.dosyaYolu, true);
    const boyutla = () => {
      const s = y.sigdir();
      if (s !== null) bag.boyut(s.cols, s.rows);
    };
    const gozlemci = typeof ResizeObserver === 'function' ? new ResizeObserver(boyutla) : null;
    gozlemci?.observe(el);
    bag.kayitModu(gizliRef.current);
    const askiCik = paneliBelgeyeBagla(bag, y, kaynak.current.gorunur);
    return () => {
      askiCik();
      gozlemci?.disconnect();
      olayCik();
      cerceveCik?.();
      girdiCik();
      bag.kapat();
      y.birak();
      baglanti.current = null;
      yuzey.current = null;
    };
  }, [termId, istemci, yuzeyKur, kaynak]);

  // Kayıt perdesi: açılınca ekran temizlenir ve girdi kesilir; kapanınca yeniden çizilir.
  useEffect(() => {
    baglanti.current?.kayitModu(gizli);
  }, [gizli, termId]);

  // Panel görünür olunca terminal klavye odağını alır.
  useEffect(() => {
    baglanti.current?.gorunurluk(gorunur);
    yuzey.current?.gorunurluk?.(gorunur && !gizli);
    if (!gorunur || gizli) return;
    const y = yuzey.current;
    const s = y?.sigdir();
    if (s !== null && s !== undefined) baglanti.current?.boyut(s.cols, s.rows);
    y?.odakla();
  }, [gorunur, gizli, odak, termId]);

  return (
    <section className="trm-panel" aria-label={gizli ? 'Terminal' : `Kabuk: ${hedefAdi(sekme.hedef)}`}>
      <div className="trm-panel-ust">
        <span className="trm-panel-baslik">{gizli ? 'Terminal' : `${hedefAdi(sekme.hedef)} · ${sekme.baslik}`}</span>
      </div>
      {!gizli && kanalYok && <p className="trm-not" role="alert">Terminal kanalı yok; uygulamayı yeniden başlat.</p>}
      {!gizli && eksik && <p className="trm-not" role="status">Önceki çıktının bir kısmı bellekte yok.</p>}
      {!gizli && durum !== 'canli' && (
        <div className="trm-durum" role="status" data-durum={durum}>
          <span>{durum === 'bitti'
            ? (cikisKodu !== undefined && cikisKodu !== 0 ? `Kabuk kapandı (kod ${cikisKodu})` : 'Kabuk kapandı')
            : 'Bağlantı kesildi'}</span>
          <button type="button" className="ikincil kucuk" onClick={yenidenAc}>Yeniden aç</button>
        </div>
      )}
      {!gizli && mesaj !== null && <p className="trm-not" role="status">{mesaj}</p>}
      <div className="trm-govde">
        <div ref={kap} className="trm-xterm" inert={gizli} />
        {gizli && <div className="trm-perde" role="status">Kayıt modu: terminal gizli</div>}
      </div>
    </section>
  );
}
