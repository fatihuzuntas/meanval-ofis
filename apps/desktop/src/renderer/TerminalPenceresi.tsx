// Ayrık terminal penceresi kökü: yalnız bağlantı, kayıt modu doğrulaması ve Terminal görünümü (sahne, sekme, Composer yok).
// Olaylara yalnız modRev için abone olunur (istemci.kabulEt); olay içeriği tutulmaz.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { OfisDurumuSemasi, TerminalListeSonucuSemasi } from '@ofis/contracts';
import type { BaglantiDurumu } from '../ortak/kopru.js';
import { OfisBaglamiNesnesi, useModRev, type OfisBaglami } from './durum/baglam.js';
import { hataMetni, RpcIstemcisi } from './durum/istemci.js';
import { OlayDeposu } from './durum/olayDeposu.js';
import { KaynakSaglayici } from './durum/kaynakDurumu.js';
import { KaynakSeridi } from './ortak/KaynakSeridi.js';
import { kurumListesi, TUMU } from './ortak/kurumlar.js';
import { terminalSecDinle } from './kabuk/terminalSecTamponu.js';
import { useTerminalSekmeleri } from './sekmeler/terminal/TerminalPaneli.js';
import { AyirmaDugmesi, claudeSekmesi, TerminalGorunumu, type TerminalAyirma } from './sekmeler/terminal/TerminalGorunumu.js';
import { useKabukSekmeleri } from './sekmeler/terminal/kabukSekmeleri.js';
import type { XtermYuzeyi } from './sekmeler/terminal/xtermBagla.js';
import './terminalPenceresi.css';

/** Kayıt modunda ya da mod bilinmezken başlık nötr (Uygulama ile aynı kural). */
const BASLIK_NOTR = 'Ofis';
const BASLIK_NORMAL = 'Meanval Ofis · Terminaller';
const KURUMLAR = kurumListesi(new Map());

export interface TerminalPenceresiOzellikleri {
  /** Test kancası: gerçek xterm yerine sahte yüzey. */
  yuzeyKur?: (kap: HTMLElement, yeniSatir: () => void) => XtermYuzeyi;
}

export function TerminalPenceresi({ yuzeyKur }: TerminalPenceresiOzellikleri) {
  const istemci = useMemo(() => new RpcIstemcisi(window.ofis), []);
  const olaylar = useMemo(() => new OlayDeposu(), []);
  const [baglanti, setBaglanti] = useState<BaglantiDurumu | null>(null);
  const [kayitModu, setKayitModu] = useState<boolean | null>(null);
  const [dogruRev, setDogruRev] = useState<number | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [deneme, setDeneme] = useState(0);
  /** Ana pencereden gelen seçim isteği; mod doğrulanıp normal moddayken işlenir (`n` aynı oturuma yeniden gidişi ayırır). */
  const [secIstegi, setSecIstegi] = useState<{ termId: string; n: number } | null>(null);
  const bagli = baglanti?.durum === 'bagli';
  const modRev = useModRev(istemci);
  const claude = useTerminalSekmeleri();
  const kabuk = useKabukSekmeleri();

  useEffect(() => window.ofis.baglanti(setBaglanti), []);

  // Uygulama.tsx ile aynı kilit: bağlantı ya da modRev değişince görünüm kapanır, ofis.durum ile doğrulanınca açılır.
  useEffect(() => {
    setKayitModu(null);
    if (!bagli) {
      istemci.sifirla();
      return;
    }
    let iptal = false;
    let cik: (() => void) | null = null;
    void istemci.cagir('ofis.durum', {}, OfisDurumuSemasi).then((s) => {
      if (iptal || s === null) return;
      if (!s.ok) {
        setHata(hataMetni(s));
        return;
      }
      setHata(null);
      setKayitModu(s.veri.kayitModu);
      setDogruRev(modRev);
      // Yalnız revizyon bekçisi: kayıt modu değişince yeni modRev'li olay kilidi tetikler.
      cik = window.ofis.abone(s.veri.lastEventId, (_olay, rev) => { istemci.kabulEt(rev); });
    });
    return () => {
      iptal = true;
      cik?.();
    };
  }, [bagli, modRev, istemci, deneme]);

  useEffect(() => {
    document.title = kayitModu === false ? BASLIK_NORMAL : BASLIK_NOTR;
  }, [kayitModu]);

  // × ile kapatılmış oturum da seçilebilir: `claude.ac` kapalı işaretini siler.
  useEffect(() => terminalSecDinle(window.ofis, (termId) => setSecIstegi((o) => ({ termId, n: (o?.n ?? 0) + 1 }))), []);

  const modDogrulandi = kayitModu !== null && dogruRev === modRev;
  const acik = modDogrulandi && kayitModu === false;
  const { ac: claudeAc, sec: claudeSec } = claude;
  const kabukSec = kabuk.sec;
  const kabukVar = kabuk.liste.some((s) => s.termId === secIstegi?.termId);
  // Seçilen oturum: kabuksa seçilir; Claude ise host listesinden sekme olarak açılır (× ile kapatılmış olsa da).
  useEffect(() => {
    if (secIstegi === null || !acik) return;
    const { termId } = secIstegi;
    setSecIstegi(null);
    if (kabukVar) {
      kabukSec(termId);
      return;
    }
    void istemci.cagir('terminal.liste', {}, TerminalListeSonucuSemasi).then((l) => {
      if (l === null || !l.ok) return;
      const o = l.veri.oturumlar.find((x) => x.termId === termId);
      if (o !== undefined) claudeAc(claudeSekmesi(o));
      else claudeSec(termId);
    });
  }, [secIstegi, acik, kabukVar, kabukSec, claudeAc, claudeSec, istemci]);

  const birlestir = useCallback(() => { void window.ofis.terminalPenceresi?.('birlestir'); }, []);
  const ayirma: TerminalAyirma = useMemo(() => ({ eylem: 'birlestir', tikla: birlestir }), [birlestir]);

  const baglam: OfisBaglami = {
    istemci, olaylar, kayitModu: kayitModu !== false, modDogrulandi, kurum: TUMU, kurumlar: KURUMLAR,
    secKurum: () => undefined, kurumBildir: () => undefined,
  };
  const kilitli = kayitModu === null;
  const gorunur = bagli && !kilitli;

  return (
    <OfisBaglamiNesnesi.Provider value={baglam}>
      {/* Ana pencereyle aynı yoklama: şerit ve bellek onayı (sahne yok). */}
      <KaynakSaglayici istemci={istemci} bagli={bagli}>
      <div className="trm-pencere">
        <KaynakSeridi />
        {!gorunur && (
          // Görünüm kurulmadan da "Ana pencereye al" erişilebilir (host kopukken pencere tuzak olmasın).
          <div className="trm-pencere-perde">
            <p className="kart" role="status">
              {!bagli ? (baglanti?.durum === 'baglaniyor' || baglanti === null ? 'Host’a bağlanılıyor…' : 'Host’a bağlanılamıyor.')
                : hata === null ? 'Kayıt modu doğrulanıyor…' : 'Kayıt modu doğrulanamadı; terminaller kilitli.'}
              {bagli && hata !== null && <> <button type="button" className="ikincil kucuk" onClick={() => setDeneme((n) => n + 1)}>Yeniden dene</button></>}
              {!bagli && baglanti !== null && baglanti.durum !== 'baglaniyor' && (
                <> <button type="button" className="ikincil kucuk" onClick={() => void window.ofis.yenidenBaglan()}>Yeniden bağlan</button></>
              )}
            </p>
            <AyirmaDugmesi ayirma={ayirma} />
          </div>
        )}
        <main>
          <section id="panel-terminal" hidden={!gorunur}>
            <TerminalGorunumu gorunur={gorunur} claude={claude} kabuk={kabuk} ayirma={ayirma}
              {...(yuzeyKur === undefined ? {} : { yuzeyKur, kabukYuzeyKur: yuzeyKur })} />
          </section>
        </main>
      </div>
      </KaynakSaglayici>
    </OfisBaglamiNesnesi.Provider>
  );
}
