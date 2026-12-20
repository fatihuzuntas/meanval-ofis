// Terminal geçmişi: Ofisten açılan oturumlar (terminal.liste) ve seçili klasördeki diğer CLI oturumları
// (terminal.disGecmis; başlık yalnız bellekte, kayıt modunda hiç çağrılmaz) + "Sürdür".
import { useCallback, useState, type ReactNode } from 'react';
import {
  TerminalBaslatSonucuSemasi, TerminalDisGecmisSonucuSemasi, TerminalSurdurSonucuSemasi,
  type TerminalDisOturumu, type TerminalHedef, type TerminalOturumu,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { GoreliZaman, useSimdi } from '../../tasarim/zaman.js';
import { hedefAdi, type TerminalSekmeleri, type TerminalSekmesi } from './TerminalPaneli.js';
import { kaynakOnayiParam, useBellekOnayi } from './bellekOnayi.js';
import { gunlereBol } from './gunGruplari.js';

export interface SurdurKaynagi {
  sessionId: string;
  hedef: TerminalHedef;
  hesapId: string;
  baslik: string;
}

export interface TerminalEylemleri {
  mesgul: boolean;
  hata: string | null;
  /** Panelden kararlı terminal kimliğiyle, geçmişten oturum kimliğiyle sürdürür. */
  surdur(k: SurdurKaynagi, eski?: string): Promise<void>;
  /** Güven reddinden sonra: ilk soru bellekteyse yeniden başlatır, değilse sürdürür. */
  tekrarAc(s: TerminalSekmesi): Promise<void>;
  /** Bellek kritik onayı (sorulmuyorsa null); hatanın yanında çizilir. */
  bellekKutusu: ReactNode;
}

/** Kayıt modu ya da doğrulanmamış mod revizyonu: terminal başlığı/geçmişi gösterilmez, açılmaz. */
export function useTerminalGizli(): boolean {
  const { kayitModu, modDogrulandi } = useOfis();
  return kayitModu || modDogrulandi === false;
}

export function useTerminalEylemleri(sekmeler: TerminalSekmeleri, degisti: () => void): TerminalEylemleri {
  const { istemci } = useOfis();
  const kayitModu = useTerminalGizli();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const { kapili, kutu: bellekKutusu } = useBellekOnayi();
  const surdur = useCallback(async (k: SurdurKaynagi, eski?: string) => {
    if (kayitModu || mesgul) return;
    setMesgul(true);
    setHata(null);
    const parametreler = eski === undefined ? { sessionId: k.sessionId, hedef: k.hedef, hesapId: k.hesapId } : { termId: eski };
    const s = await kapili((onay) => istemci.cagir('terminal.surdur', { ...parametreler, ...kaynakOnayiParam(onay) }, TerminalSurdurSonucuSemasi));
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      return;
    }
    const yeni: TerminalSekmesi = { termId: s.veri.termId, sessionId: k.sessionId, hedef: k.hedef, hesapId: k.hesapId, baslik: k.baslik, uzaktan: s.veri.uzaktan === true };
    const onceki = sekmeler.liste.find((t) => t.termId === (eski ?? yeni.termId));
    if (onceki === undefined) sekmeler.ac(yeni);
    else sekmeler.degistir(onceki.termId, { ...yeni, akisYenile: (onceki.akisYenile ?? 0) + 1 });
    degisti();
  }, [istemci, kayitModu, mesgul, sekmeler, degisti, kapili]);
  const tekrarAc = useCallback(async (t: TerminalSekmesi) => {
    if (t.soru === undefined) {
      await surdur(t, t.termId);
      return;
    }
    if (kayitModu || mesgul) return;
    setMesgul(true);
    setHata(null);
    const params = { hedef: t.hedef, hesapId: t.hesapId, soru: t.soru, baslik: t.baslik };
    const s = await kapili((onay) => istemci.cagir('terminal.baslat', { ...params, ...kaynakOnayiParam(onay) }, TerminalBaslatSonucuSemasi));
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      return;
    }
    sekmeler.degistir(t.termId, { ...t, termId: s.veri.termId, sessionId: s.veri.sessionId, uzaktan: s.veri.uzaktan === true });
    degisti();
  }, [istemci, kayitModu, mesgul, sekmeler, surdur, degisti, kapili]);
  return { mesgul, hata, surdur, tekrarAc, bellekKutusu };
}

const ayniHedef = (a: TerminalHedef, b: TerminalHedef) =>
  a.tur === 'proje' ? b.tur === 'proje' && a.projeId === b.projeId : b.tur === 'kisisel' && a.konu === b.konu;

const DURUM_ETIKETI: Readonly<Record<TerminalOturumu['durum'], string>> = { canli: 'Canlı', bitti: 'Bitti', kesildi: 'Kesildi' };

export interface GecmisOzellikleri {
  sekmeler: TerminalSekmeleri;
  oturumlar: readonly TerminalOturumu[];
  eylem: TerminalEylemleri;
  /** Seçili terminalin hedefi: önce onun oturumları, altta o klasörün diğer CLI oturumları. */
  secili: TerminalSekmesi | null;
}

export function Gecmis({ sekmeler, oturumlar, eylem, secili }: GecmisOzellikleri) {
  const kayitModu = useTerminalGizli();
  const simdi = useSimdi();
  if (kayitModu) return null;
  const basliklar = new Map(sekmeler.liste.map((s) => [s.sessionId, s.baslik]));
  // Canlılar önce; seçili hedefin oturumları üstte, sonra en yeni etkinlik.
  const sirali = [...oturumlar].sort((a, b) => {
    const c = Number(b.durum === 'canli') - Number(a.durum === 'canli');
    if (c !== 0) return c;
    const h = secili === null ? 0 : Number(ayniHedef(b.hedef, secili.hedef)) - Number(ayniHedef(a.hedef, secili.hedef));
    return h !== 0 ? h : b.sonEtkinlik - a.sonEtkinlik;
  }).slice(0, 60);
  // Güne göre: canlı ya da bugün etkinliği olan oturum Bugün'de; ilk grup açık, diğerleri tıklayınca.
  const gunler = gunlereBol(sirali, (o) => o.sonEtkinlik, simdi, (o) => o.durum === 'canli');
  const ofisOturumlari = new Set(oturumlar.filter((o) => secili !== null && o.hesapId === secili.hesapId
    && ayniHedef(o.hedef, secili.hedef)).map((o) => o.sessionId));
  return (
    <div className="trm-gecmis">
      <h3 className="trm-gecmis-baslik">Ofisten açılanlar</h3>
      {eylem.hata !== null && <p className="hata" role="alert">{eylem.hata}</p>}
      {eylem.bellekKutusu}
      {sirali.length === 0
        ? <p className="ipucu">Henüz terminal açılmadı. Soru kutusunda “Terminalde aç”ı kullan.</p>
        : gunler.map((g, i) => (
          <details key={g.gun} className="trm-gun" open={i === 0}>
            <summary className="trm-gun-baslik">{g.etiket} <span className="trm-gun-sayi">{g.ogeler.length}</span></summary>
            <ul className="trm-oturumlar">
              {g.ogeler.map((o) => (
                <OturumSatiri key={o.termId} o={o} baslik={basliklar.get(o.sessionId) ?? hedefAdi(o.hedef)}
                  aktif={secili?.termId === o.termId} sekmeler={sekmeler} eylem={eylem} simdi={simdi} />
              ))}
            </ul>
          </details>
        ))}
      {secili !== null && (
        <DisGecmis key={`${secili.hesapId}:${secili.hedef.tur === 'proje' ? 'p:' + secili.hedef.projeId : 'k:' + secili.hedef.konu}`} hedef={secili.hedef} hesapId={secili.hesapId} haric={ofisOturumlari} eylem={eylem} />
      )}
    </div>
  );
}

function OturumSatiri({ o, baslik, aktif, sekmeler, eylem, simdi }: {
  o: TerminalOturumu; baslik: string; aktif: boolean; sekmeler: TerminalSekmeleri; eylem: TerminalEylemleri; simdi: number;
}) {
  return (
    <li className="trm-oturum" data-durum={o.durum} aria-current={aktif ? 'true' : undefined}>
      {o.durum === 'canli'
        ? (
          <button type="button" className="trm-oturum-ac" onClick={() => sekmeler.ac({ termId: o.termId, sessionId: o.sessionId, hedef: o.hedef, hesapId: o.hesapId, baslik, uzaktan: o.uzaktan === true })}>
            <span className="trm-oturum-ad">{baslik}</span>
            <span className="trm-oturum-alt">{hedefAdi(o.hedef)} · {DURUM_ETIKETI[o.durum]}</span>
          </button>
        )
        : (
          <>
            <span className="trm-oturum-metin">
              <span className="trm-oturum-ad">{baslik}</span>
              <span className="trm-oturum-alt">{hedefAdi(o.hedef)} · {DURUM_ETIKETI[o.durum]} · <GoreliZaman ms={o.sonEtkinlik} simdi={simdi} /></span>
            </span>
            <button type="button" className="ikincil kucuk" disabled={eylem.mesgul}
              onClick={() => void eylem.surdur({ sessionId: o.sessionId, hedef: o.hedef, hesapId: o.hesapId, baslik })}>Sürdür</button>
          </>
        )}
    </li>
  );
}

/** Seçili klasörün Ofis dışında açılmış CLI oturumları; liste açılınca bir kez okunur. */
function DisGecmis({ hedef, hesapId, haric, eylem }: {
  hedef: TerminalHedef; hesapId: string; haric: ReadonlySet<string>; eylem: TerminalEylemleri;
}) {
  const { istemci } = useOfis();
  const kayitModu = useTerminalGizli();
  const simdi = useSimdi();
  const [liste, setListe] = useState<readonly TerminalDisOturumu[] | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [yukleniyor, setYukleniyor] = useState(false);

  async function yukle() {
    if (kayitModu || yukleniyor) return;
    setYukleniyor(true);
    setHata(null);
    const s = await istemci.cagir('terminal.disGecmis', { hedef, hesapId, sinir: 20 }, TerminalDisGecmisSonucuSemasi);
    setYukleniyor(false);
    if (s === null) return;
    if (!s.ok) setHata(hataMetni(s));
    else setListe(s.veri.oturumlar);
  }

  const gorunen = (liste ?? []).filter((o) => !haric.has(o.sessionId));
  return (
    <details className="trm-dis" onToggle={(e) => { if (e.currentTarget.open && liste === null) void yukle(); }}>
      <summary>Bu {hedef.tur === 'proje' ? 'projedeki' : 'konudaki'} diğer CLI oturumları</summary>
      {yukleniyor && <p className="ipucu" role="status">Okunuyor…</p>}
      {hata !== null && <p className="hata" role="alert">{hata}</p>}
      {liste !== null && gorunen.length === 0 && <p className="ipucu">Başka oturum yok.</p>}
      {gorunen.length > 0 && (
        <ul className="trm-oturumlar">
          {gorunen.map((o) => (
            <li key={o.sessionId} className="trm-oturum" data-durum="bitti">
              <span className="trm-oturum-metin">
                <span className="trm-oturum-ad">{o.baslik === '' ? 'Başlıksız oturum' : o.baslik}</span>
                <span className="trm-oturum-alt"><GoreliZaman ms={o.sonDegisim} simdi={simdi} />{o.gitDali === undefined ? '' : ` · ${o.gitDali}`}</span>
              </span>
              <button type="button" className="ikincil kucuk" disabled={eylem.mesgul}
                onClick={() => void eylem.surdur({ sessionId: o.sessionId, hedef, hesapId, baslik: o.baslik === '' ? hedefAdi(hedef) : o.baslik })}>Sürdür</button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
