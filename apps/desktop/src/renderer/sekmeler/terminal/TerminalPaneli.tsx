// Görevler'deki gömülü Claude terminali: xterm, durum çubuğu (bitti/kesildi/güven reddi), kayıt perdesi.
// Açık terminal sekmeleri Uygulama'da tutulur (mod geçişinde Görevler yeniden kurulsa da kalır); içerik yalnız bellekte.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { TerminalOkSonucuSemasi, type TerminalHedef } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataKoduMetni } from '../../durum/hataMetinleri.js';
import { scrollbackSec, useBellekKademesi } from '../../durum/kaynakDurumu.js';
import {
  girisOlaylariniBagla, TerminalBaglantisi, type TerminalPanelDurumu, type XtermYuzeyi,
} from './xtermBagla.js';
import { xtermKur, type XtermSecenekleri } from './xtermKur.js';
import { belgeAskisiniIzle } from './belgeAskisi.js';
import { adresiIzle, OturumAdresiTarayici } from './oturumAdresi.js';
import './terminal.css';

export interface TerminalSekmesi {
  termId: string;
  sessionId: string;
  hedef: TerminalHedef;
  hesapId: string;
  /** Sekme adı: sorunun ilk satırı ya da hedef adı (yalnız bellekte). */
  baslik: string;
  /** Bu pencereden açıldıysa ilk soru; güven reddinde "Tekrar aç" bununla yeniden başlatır. */
  soru?: string;
  /** Aynı sekmede sürdürme tamamlandığında bağlantıyı yeniler. */
  akisYenile?: number;
  /** RC ile açıldı; yalnız bellekte. */
  uzaktan?: boolean;
}

export interface TerminalSekmeleri {
  readonly liste: readonly TerminalSekmesi[];
  readonly secili: string | null;
  /** Panel odağı: her yeni istek terminale klavye odağı verir. */
  readonly odak: number;
  /** Büyütülmüş görünüm (Görevler'in tamamı); yalnız bellekte, oturum boyunca. */
  readonly buyuk: boolean;
  buyukAyarla(v: boolean): void;
  ac(s: TerminalSekmesi): void;
  sec(termId: string): void;
  kapat(termId: string): void;
  /** Sürdürülen ya da yeniden açılan oturum aynı sekmenin yerine geçer. */
  degistir(eskiTermId: string, yeni: TerminalSekmesi): void;
}

/** Terminal görünümü için: var olan oturumları odak ve seçimi değiştirmeden ekler. */
export interface TerminalSekmeleriEkle extends TerminalSekmeleri {
  /** Tekilleştirir, × ile kapatılanları atlar; seçim yalnız boşsa ilk eklenene düşer. */
  ekle(liste: readonly TerminalSekmesi[]): void;
  /** Kullanıcı × ile kapattı ve bilinçli yeniden açmadı. */
  kapaliMi(termId: string): boolean;
  /** Klavye odağını en son bilinçli isteyen sekme (ac/sec/degistir/Büyüt); arka plan `ekle` değiştirmez. */
  readonly odakHedefi: string | null;
}

export function hedefAdi(h: TerminalHedef): string {
  return h.tur === 'proje' ? h.ad : `Kişisel: ${h.konu}`;
}

/** Sorunun ilk dolu satırı, en çok 80 karakter (kod noktası). */
export function baslikUret(soru: string): string {
  const satir = soru.split(/\r?\n/).map((s) => s.trim()).find((s) => s !== '') ?? '';
  const k = Array.from(satir);
  return k.length <= 80 ? satir : `${k.slice(0, 79).join('')}…`;
}

interface SekmeDurumu {
  liste: readonly TerminalSekmesi[];
  secili: string | null;
  odak: number;
  buyuk: boolean;
  odakHedefi: string | null;
}

/** Tek durum nesnesi: geri çağrılar kararlı, art arda kapatma bayat listeye bakmaz. */
export function useTerminalSekmeleri(): TerminalSekmeleriEkle {
  const [d, setD] = useState<SekmeDurumu>({ liste: [], secili: null, odak: 0, buyuk: false, odakHedefi: null });
  // Kullanıcının × ile kapattığı oturumlar: `ekle` geri getirmez, bilinçli `ac`/`degistir` affeder (iki ekran ortak).
  const kapananlar = useRef(new Set<string>());
  const ac = useCallback((s: TerminalSekmesi) => {
    kapananlar.current.delete(s.termId);
    setD((o) => ({
      ...o, liste: o.liste.some((x) => x.termId === s.termId) ? o.liste : [...o.liste, s], secili: s.termId, odak: o.odak + 1, odakHedefi: s.termId,
    }));
  }, []);
  const ekle = useCallback((yeniler: readonly TerminalSekmesi[]) => {
    setD((o) => {
      const eklenecek = yeniler.filter((s, i) => !kapananlar.current.has(s.termId) && !o.liste.some((x) => x.termId === s.termId) && yeniler.findIndex((y) => y.termId === s.termId) === i);
      if (eklenecek.length === 0) return o;
      return { ...o, liste: [...o.liste, ...eklenecek], secili: o.secili ?? eklenecek[0]?.termId ?? null };
    });
  }, []);
  const sec = useCallback((termId: string) => {
    setD((o) => ({ ...o, secili: termId, odak: o.odak + 1, odakHedefi: termId }));
  }, []);
  const kapat = useCallback((termId: string) => {
    kapananlar.current.add(termId);
    setD((o) => {
      const liste = o.liste.filter((x) => x.termId !== termId);
      if (o.secili !== termId) return { ...o, liste };
      const secili = liste.at(-1)?.termId ?? null;
      return { ...o, liste, secili, odakHedefi: secili };
    });
  }, []);
  const degistir = useCallback((eski: string, yeni: TerminalSekmesi) => {
    kapananlar.current.delete(yeni.termId);
    setD((o) => ({
      ...o, liste: o.liste.some((x) => x.termId === eski) ? o.liste.map((x) => (x.termId === eski ? yeni : x)) : [...o.liste, yeni],
      secili: yeni.termId, odak: o.odak + 1, odakHedefi: yeni.termId,
    }));
  }, []);
  const buyukAyarla = useCallback((buyuk: boolean) => {
    setD((o) => (o.buyuk === buyuk ? o : { ...o, buyuk, odak: o.odak + 1, odakHedefi: o.secili }));
  }, []);
  const kapaliMi = useCallback((termId: string) => kapananlar.current.has(termId), []);
  return useMemo(() => ({ ...d, ac, ekle, kapaliMi, sec, kapat, degistir, buyukAyarla }), [d, ac, ekle, kapaliMi, sec, kapat, degistir, buyukAyarla]);
}

const DURUM_METNI: Readonly<Record<Exclude<TerminalPanelDurumu, 'canli'>, string>> = {
  bitti: 'Oturum bitti',
  kesildi: 'Bağlantı kesildi',
  guvenReddi: 'Klasöre güven verilmedi ya da Claude açılamadı',
};

export interface TerminalPaneliOzellikleri {
  sekme: TerminalSekmesi;
  /** Panel ekranda mı (sekme seçili ve Görevler açık). */
  gorunur: boolean;
  odak: number;
  /** Görünür olunca klavye odağını alır mı (yalnız bilinçli açılan/seçilen sekme); varsayılan evet. */
  odakAlir?: boolean;
  surdur(): void;
  tekrarAc(): void;
  /** Büyüt/Küçült; verilmezse düğme yok. */
  buyuk?: boolean;
  buyukDegistir?: (v: boolean) => void;
  /** Test kancası: gerçek xterm yerine sahte yüzey. */
  yuzeyKur?: YuzeyKurucu;
}

/** xterm kurucusu (gerçek `xtermKur` ya da test yüzeyi); seçenek bellek kademesine göre geçmiş uzunluğu. */
export type YuzeyKurucu = (kap: HTMLElement, yeniSatir: () => void, secenek?: XtermSecenekleri) => XtermYuzeyi;

export interface PanelKaynagi {
  /** Yeni xterm'in seçeneği: bellek baskısında kısa geçmiş. */
  secenek: XtermSecenekleri;
  /** Panel ekranda ve perdesiz mi (WebGL ilk yüklemesi). */
  gorunur: boolean;
}

/** Kurulum efektinin okuduğu son değer; kademe değişimi açık xterm'i yeniden kurmaz (yalnız yenileri etkiler). */
export function usePanelKaynagi(gorunur: boolean, gizli: boolean): RefObject<PanelKaynagi> {
  const deger: PanelKaynagi = { secenek: { scrollback: scrollbackSec(useBellekKademesi()) }, gorunur: gorunur && !gizli };
  const ref = useRef(deger);
  ref.current = deger;
  return ref;
}

/** Kurulumda çağrılır; dönüş söküm. Belge 5 sn gizli kalınca abonelik askıya alınır, görününce sürer. */
export function paneliBelgeyeBagla(b: TerminalBaglantisi, y: XtermYuzeyi, gorunur: boolean): () => void {
  y.gorunurluk?.(gorunur);
  return belgeAskisiniIzle((a) => b.askiya(a));
}

export function TerminalPaneli({
  sekme, gorunur, odak, odakAlir = true, surdur, tekrarAc, buyuk = false, buyukDegistir, yuzeyKur = xtermKur,
}: TerminalPaneliOzellikleri) {
  const { istemci, kayitModu, modDogrulandi } = useOfis();
  const gizli = kayitModu || modDogrulandi === false;
  const gizliRef = useRef(gizli);
  gizliRef.current = gizli;
  const kaynak = usePanelKaynagi(gorunur, gizli);
  const kap = useRef<HTMLDivElement>(null);
  const baglanti = useRef<TerminalBaglantisi | null>(null);
  const yuzey = useRef<XtermYuzeyi | null>(null);
  // RC oturum adresi yalnız bu bellekte; ekran içeriği zaten renderer'da.
  const adres = useRef<OturumAdresiTarayici | null>(null);
  const [durum, setDurum] = useState<TerminalPanelDurumu>('canli');
  const [cikisKodu, setCikisKodu] = useState<number>();
  const [eksik, setEksik] = useState(false);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [kanalYok, setKanalYok] = useState(false);
  const [sonlandirSor, setSonlandirSor] = useState(false);
  const { termId, akisYenile } = sekme;
  const sonYenileme = useRef(akisYenile);

  // Kurulum: xterm + bağlantı + itme çerçeveleri + görsel/sürükle + boyut. Bağlantı perdeli başlar.
  useEffect(() => {
    const el = kap.current;
    if (el === null) return;
    let b: TerminalBaglantisi | null = null;
    const t = new OturumAdresiTarayici();
    adres.current = t;
    const y = adresiIzle(yuzeyKur(el, () => b?.yeniSatir(), kaynak.current.secenek), t);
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
    const olayCik = girisOlaylariniBagla(el, bag, window.ofis.dosyaYolu);
    const boyutla = () => {
      const s = y.sigdir();
      if (s !== null) bag.boyut(s.cols, s.rows);
    };
    const gozlemci = typeof ResizeObserver === 'function' ? new ResizeObserver(boyutla) : null;
    gozlemci?.observe(el);
    // Yeniden kurulumda (istemci/yüzey değişimi) perde durumu hemen uygulanır; yoksa bağlantı perdeli kalırdı.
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
      adres.current = null;
    };
  }, [termId, istemci, yuzeyKur, kaynak]);

  // Kayıt perdesi: açılınca ekran temizlenir ve girdi kesilir; kapanınca sonSeq'siz abone ile yeniden çizilir.
  useEffect(() => {
    baglanti.current?.kayitModu(gizli);
  }, [gizli, termId]);

  useEffect(() => {
    if (sonYenileme.current === akisYenile) return;
    sonYenileme.current = akisYenile;
    void baglanti.current?.abone(true);
  }, [akisYenile]);

  // Panel görünür olunca (açılış, sekme seçimi) terminal klavye odağını alır.
  // WebGL yalnız görünür panelde (gizli sekme DOM çiziciye düşer).
  useEffect(() => {
    baglanti.current?.gorunurluk(gorunur);
    yuzey.current?.gorunurluk?.(gorunur && !gizli);
    if (!gorunur || gizli) return;
    const y = yuzey.current;
    const s = y?.sigdir();
    if (s !== null && s !== undefined) baglanti.current?.boyut(s.cols, s.rows);
    if (odakAlir) y?.odakla();
  }, [gorunur, gizli, odak, odakAlir, termId, buyuk]);

  async function sonlandir() {
    setSonlandirSor(false);
    const s = await istemci.cagir('terminal.kapat', { termId }, TerminalOkSonucuSemasi);
    if (s !== null && !s.ok) setMesaj(hataKoduMetni(s.kod) ?? s.mesaj);
  }

  async function uzaktanAc() {
    // Yakalanmış oturum adresi varsa o; yoksa main genel claude.ai/code adresini açar.
    const a = adres.current?.adres ?? undefined;
    const s = await (a === undefined ? window.ofis?.terminalUzaktanAc() : window.ofis?.terminalUzaktanAc(a));
    if (s !== undefined && !s.ok) setMesaj(hataKoduMetni(s.hata.kod) ?? s.hata.mesaj);
  }

  // Esc yalnız terminal dışındaki panel öğelerinde küçültür; xterm içindeki Esc Claude'a gider.
  function tusBasildi(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Escape' || !buyuk || buyukDegistir === undefined) return;
    if (e.target instanceof Element && e.target.closest('.trm-xterm') !== null) return;
    e.preventDefault();
    buyukDegistir(false);
  }

  return (
    <section className="trm-panel" aria-label={gizli ? 'Terminal' : `Terminal: ${sekme.baslik}`} onKeyDown={tusBasildi}>
      <div className="trm-panel-ust">
        <span className="trm-panel-baslik">{gizli ? 'Terminal' : `${hedefAdi(sekme.hedef)} · ${sekme.baslik}`}</span>
        {!gizli && durum === 'canli' && sekme.uzaktan === true && <>
          <span className="trm-uzaktan" title="Remote Control ile açıldı; claude.ai ve Claude uygulamasından izlenebilir">Uzaktan</span>
          <button type="button" className="ikincil kucuk" onClick={() => void uzaktanAc()}>Claude'da aç</button>
        </>}
        {!gizli && durum === 'canli' && (sonlandirSor
          ? <span className="trm-sor"><button type="button" className="ikincil kucuk" onClick={() => void sonlandir()}>Evet, sonlandır</button>
            <button type="button" className="ikincil kucuk" onClick={() => setSonlandirSor(false)}>Vazgeç</button></span>
          : <button type="button" className="ikincil kucuk" onClick={() => setSonlandirSor(true)}>Sonlandır</button>)}
        {buyukDegistir !== undefined && (
          <button type="button" className="ikincil kucuk" aria-pressed={buyuk} title={buyuk ? 'Küçült (Esc)' : 'Terminali büyüt'}
            onClick={() => buyukDegistir(!buyuk)}>{buyuk ? 'Küçült' : 'Büyüt'}</button>
        )}
      </div>
      {!gizli && kanalYok && <p className="trm-not" role="alert">Terminal kanalı yok; uygulamayı yeniden başlat.</p>}
      {!gizli && eksik && <p className="trm-not" role="status">Önceki çıktının bir kısmı bellekte yok.</p>}
      {!gizli && durum !== 'canli' && (
        <div className="trm-durum" role="status" data-durum={durum}>
          <span>{durum === 'bitti' && cikisKodu !== undefined && cikisKodu !== 0
            ? `Oturum kapandı (kod ${cikisKodu})` : durum === 'guvenReddi' && cikisKodu !== undefined
              ? `${DURUM_METNI.guvenReddi} (kod ${cikisKodu})` : DURUM_METNI[durum]}</span>
          {durum === 'guvenReddi'
            ? <button type="button" className="ikincil kucuk" onClick={tekrarAc}>Tekrar aç</button>
            : <button type="button" className="ikincil kucuk" onClick={surdur}>Sürdür</button>}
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
