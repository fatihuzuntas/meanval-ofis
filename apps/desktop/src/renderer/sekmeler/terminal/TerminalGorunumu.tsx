// Terminal görünümü: Claude ve zsh terminalleri projeye göre gruplu (Chrome sekme grupları gibi).
// Tek grup açık; gruba tıklayınca açılır, diğerleri daralır. Paneller yalnız görünüm açıkken kurulur
// (Görevler ile aynı termId'ye aynı anda ikinci abonelik olmasın). Görünüm açılınca canlı oturumlar eklenir,
// hiç terminal yoksa zsh kabuğu açılır (boş Claude terminali yalnız "+" menüsünden, bilinçli). Bellek kritikken
// kendiliğinden açılış denenmez (host `bellek_kritik` derse de sessizce atlanır); kullanıcı "+" ile onaylı açar.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KAYNAK_HATA_KODLARI, TerminalKabukListeSonucuSemasi, TerminalListeSonucuSemasi, TerminalOkSonucuSemasi, type TerminalHedef, type TerminalOturumu,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import type { XtermYuzeyi } from './xtermBagla.js';
import { useTerminalEylemleri, useTerminalGizli } from './Gecmis.js';
import { TerminalPaneli, type TerminalSekmeleriEkle, type TerminalSekmesi } from './TerminalPaneli.js';
import { KabukPaneli } from './KabukPaneli.js';
import type { KabukSekmeleri, KabukSekmesi } from './kabukSekmeleri.js';
import {
  BOS_SECIM, gizliGrupEtiketi, gizliSekmeEtiketi, grubuAc, grupAnahtari, grupla, secimAta, secimiDuzelt, sekmeyiSec,
  type GrupSecimi,
} from './terminalGruplari.js';
import { CLAUDE_BASLIGI, kabukAc, KABUK_BASLIGI, YeniTerminalMenusu, type YeniAcilan } from './YeniTerminalMenusu.js';
import { useBellekOnayi, type KaynakKapisi } from './bellekOnayi.js';
import './terminal.css';
import './terminalGorunumu.css';

const VARSAYILAN_HEDEF: TerminalHedef = { tur: 'kisisel', konu: 'genel' };
export const BELLEK_ATLANDI_METNI = 'Bellek kritik — “+” ile yine de açabilirsiniz.';

export interface TerminalGorunumuOzellikleri {
  /** Görünüm ekranda mı. Değilse hiçbir panel kurulmaz (abonelikler bırakılır); durum ve sekmeler Uygulama'da kalır. */
  gorunur: boolean;
  /** Uygulama'daki Claude sekmeleri (`useTerminalSekmeleri()` dönüşü; Görevler ile paylaşılır). */
  claude: TerminalSekmeleriEkle;
  /** Uygulama'daki zsh sekmeleri (`useKabukSekmeleri()` dönüşü). */
  kabuk: KabukSekmeleri;
  /** Test kancaları: gerçek xterm yerine sahte yüzey. */
  yuzeyKur?: (kap: HTMLElement, yeniSatir: () => void) => XtermYuzeyi;
  kabukYuzeyKur?: (kap: HTMLElement, yeniSatir: () => void) => XtermYuzeyi;
  /** Ayrık pencere düğmesi: ana pencerede `ayir`, ayrık pencerede `birlestir`. Verilmezse düğme yok. */
  ayirma?: TerminalAyirma | undefined;
}

export interface TerminalAyirma {
  eylem: 'ayir' | 'birlestir';
  tikla(): void;
}

const AYIRMA_ETIKETI: Readonly<Record<TerminalAyirma['eylem'], string>> = { ayir: 'Ayrı pencerede aç', birlestir: 'Ana pencereye al' };

/** "+" düğmesinin sağındaki yalnız simgeli düğme (kayıt modunda da çalışır; içerik göstermez). */
export function AyirmaDugmesi({ ayirma }: { ayirma: TerminalAyirma }) {
  const ad = AYIRMA_ETIKETI[ayirma.eylem];
  return (
    <button type="button" className="ikincil trm-ayir" aria-label={ad} title={ad} data-eylem={ayirma.eylem} onClick={ayirma.tikla}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden="true" focusable="false">
        {ayirma.eylem === 'ayir'
          ? <path d="M9.5 2.5h4v4M13.5 2.5L8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
          : <path d="M8 8l5.5-5.5M8 8V4.5M8 8h3.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />}
      </svg>
    </button>
  );
}

/** Host'taki canlı oturumdan sekme; Görevler de aynı eşlemeyle geri ekler (iki ekranda aynı başlık). */
export const claudeSekmesi = (o: TerminalOturumu): TerminalSekmesi => ({
  termId: o.termId, sessionId: o.sessionId, hedef: o.hedef, hesapId: o.hesapId, baslik: CLAUDE_BASLIGI, uzaktan: o.uzaktan === true,
});

/** Kendiliğinden açılan kabuğun hedefi: en yeni etkinlikli oturumun hedefi, yoksa kişisel `genel`. */
function varsayilanHedef(oturumlar: readonly TerminalOturumu[]): TerminalHedef {
  const son = [...oturumlar].sort((a, b) => b.sonEtkinlik - a.sonEtkinlik)[0];
  return son?.hedef ?? VARSAYILAN_HEDEF;
}

export function TerminalGorunumu({ gorunur, claude, kabuk, yuzeyKur, kabukYuzeyKur, ayirma }: TerminalGorunumuOzellikleri) {
  const { istemci } = useOfis();
  const gizli = useTerminalGizli();
  const eylem = useTerminalEylemleri(claude, () => undefined);
  const onay = useBellekOnayi();
  const { kritikMi } = onay;
  // Kendiliğinden açılan kabuk bellek kritik yüzünden atlandı (boş durum metni).
  const [bellekAtlandi, setBellekAtlandi] = useState(false);
  const [secim, setSecim] = useState<GrupSecimi>(BOS_SECIM);
  const [hata, setHata] = useState<string | null>(null);
  const [acilis, setAcilis] = useState(false);
  const acilisRef = useRef(false);
  // Seçili sekmenin kapatılması seçim eşitlemesini atlar (komşu gruba sıçramasın).
  const [kapatma, setKapatma] = useState(false);
  const [gorulen, setGorulen] = useState({ claude: claude.secili, kabuk: kabuk.secili });
  const son = useRef({ claude, kabuk });
  son.current = { claude, kabuk };

  const gruplar = useMemo(() => grupla([
    ...claude.liste.map((s) => ({ termId: s.termId, tur: 'claude' as const, hedef: s.hedef, baslik: s.baslik })),
    ...kabuk.liste.map((s) => ({ termId: s.termId, tur: 'kabuk' as const, hedef: s.hedef, baslik: s.baslik })),
  ]), [claude.liste, kabuk.liste]);
  // Dışarıdan (Composer, Geçmiş, "+") seçili sekme değişirse görünümün seçimi ve grubu ona taşınır; aynı render'da
  // düzeltildiği için odak yalnız yeni seçili panele gider.
  if (gorulen.claude !== claude.secili || gorulen.kabuk !== kabuk.secili) {
    setGorulen({ claude: claude.secili, kabuk: kabuk.secili });
    if (kapatma) setKapatma(false);
    else {
      const yeni = claude.secili !== gorulen.claude && claude.secili !== null ? claude.secili
        : kabuk.secili !== gorulen.kabuk && kabuk.secili !== null ? kabuk.secili : null;
      if (yeni !== null) setSecim(sekmeyiSec(secim, gruplar, yeni));
    }
  }
  const etkin = secimiDuzelt(secim, gruplar, claude.secili ?? kabuk.secili);
  const acikGrup = gruplar.find((g) => g.anahtar === etkin.grup);

  function acildi(a: YeniAcilan) {
    setBellekAtlandi(false);
    if (a.tur === 'claude') claude.ac(a.sekme);
    else kabuk.ac(a.sekme);
    setSecim((s) => secimAta(s, grupAnahtari(a.sekme.hedef), a.sekme.termId));
  }

  // Görünüm açılınca: canlı Claude ve kabuk oturumları eksikse sekme olarak eklenir; hiç sekme yoksa zsh kabuğu.
  useEffect(() => {
    if (!gorunur || gizli) return;
    let iptal = false;
    void (async () => {
      const [l, k] = await Promise.all([
        istemci.cagir('terminal.liste', {}, TerminalListeSonucuSemasi),
        istemci.cagir('terminal.kabukListe', {}, TerminalKabukListeSonucuSemasi),
      ]);
      if (iptal || l === null) return;
      if (!l.ok) {
        setHata(hataMetni(l));
        return;
      }
      const { claude: c, kabuk: kb } = son.current;
      const yeniClaude = l.veri.oturumlar.filter((o) => o.durum === 'canli' && !c.kapaliMi(o.termId) && !c.liste.some((x) => x.termId === o.termId)).map(claudeSekmesi);
      const yeniKabuk: KabukSekmesi[] = (k !== null && k.ok ? k.veri.oturumlar : [])
        .filter((o) => !kb.liste.some((x) => x.termId === o.termId))
        .map((o) => ({ termId: o.termId, hedef: o.hedef, baslik: KABUK_BASLIGI }));
      if (yeniClaude.length > 0) c.ekle(yeniClaude);
      if (yeniKabuk.length > 0) kb.ekle(yeniKabuk);
      if (c.liste.length + kb.liste.length + yeniClaude.length + yeniKabuk.length > 0 || acilisRef.current) return;
      if (kritikMi()) {
        setBellekAtlandi(true);
        return;
      }
      acilisRef.current = true;
      setAcilis(true);
      let bellekKritik = false;
      // Onaysız tek deneme; host bellek_kritik derse hata gösterilmez, atlanır.
      const sessiz: KaynakKapisi = async (cagri) => {
        const r = await cagri(false);
        if (r === null || r.ok || r.kod !== KAYNAK_HATA_KODLARI.bellekKritik) return r;
        bellekKritik = true;
        return null;
      };
      const s = await kabukAc(istemci, varsayilanHedef(l.veri.oturumlar), sessiz);
      acilisRef.current = false;
      setAcilis(false);
      if (bellekKritik) setBellekAtlandi(true);
      if (s === null) return;
      if (s.ok) acildi(s);
      else setHata(s.hata);
    })();
    return () => { iptal = true; };
    // Yalnız görünürlük/kayıt modu/istemci değişince tazelenir; kancalar son.current'tan okunur.
  }, [gorunur, gizli, istemci, kritikMi]);

  // Cep/Composer'ın başka yerden açtığı oturum: bilinmeyen termId'li sahne çerçevesi listeyi bir kez tazeler, canlılar eklenir.
  useEffect(() => {
    if (!gorunur || gizli) return;
    let iptal = false;
    const bilinen = new Set<string>();
    const birak = window.ofis.terminalDinle?.((c) => {
      if (c.tur !== 'terminal.sahne' || bilinen.has(c.termId)) return;
      bilinen.add(c.termId);
      const { claude: cl, kabuk: kb } = son.current;
      if (cl.kapaliMi(c.termId) || cl.liste.some((x) => x.termId === c.termId) || kb.liste.some((x) => x.termId === c.termId)) return;
      void istemci.cagir('terminal.liste', {}, TerminalListeSonucuSemasi).then((l) => {
        if (iptal || l === null || !l.ok) return;
        const c2 = son.current.claude;
        const yeni = l.veri.oturumlar.filter((o) => o.durum === 'canli' && !c2.kapaliMi(o.termId)).map(claudeSekmesi);
        if (yeni.length > 0) c2.ekle(yeni);
      });
    });
    return () => {
      iptal = true;
      birak?.();
    };
  }, [gorunur, gizli, istemci]);

  function sekmeSecildi(termId: string) {
    if (claude.liste.some((s) => s.termId === termId)) claude.sec(termId);
    else kabuk.sec(termId);
  }

  function grupTikla(anahtar: string) {
    const y = grubuAc(etkin, gruplar, anahtar);
    setSecim(y);
    if (y.termId !== null) sekmeSecildi(y.termId);
  }

  function claudeKapat(termId: string) {
    if (claude.secili === termId) setKapatma(true);
    claude.kapat(termId);
  }

  function sekmeTikla(termId: string) {
    setSecim(sekmeyiSec(etkin, gruplar, termId));
    sekmeSecildi(termId);
  }

  async function kabuguKapat(termId: string) {
    setHata(null);
    const s = await istemci.cagir('terminal.kapat', { termId }, TerminalOkSonucuSemasi);
    if (s === null) return;
    // Zaten bitmiş kabukta host terminal_yok der; sekme yine kalkar.
    if (!s.ok && s.kod !== 'terminal_yok') {
      setHata(hataMetni(s));
      return;
    }
    if (kabuk.secili === termId) setKapatma(true);
    kabuk.kapat(termId);
  }

  async function kabuguYenidenAc(eski: KabukSekmesi) {
    setHata(null);
    const s = await kabukAc(istemci, eski.hedef, onay.kapili);
    if (s === null) return;
    if (!s.ok || s.tur !== 'kabuk') {
      setHata(s.ok ? null : s.hata);
      return;
    }
    kabuk.degistir(eski.termId, s.sekme);
    setSecim((o) => secimAta(o, grupAnahtari(s.sekme.hedef), s.sekme.termId));
  }

  if (!gorunur) return null;
  const bos = gruplar.length === 0;
  return (
    <div className="trm-gorunum">
      <div className="trm-grup-seridi">
        <ul className="trm-gruplar" aria-label="Terminal grupları">
          {gruplar.map((g, gi) => {
            const acik = g.anahtar === etkin.grup;
            const ad = gizli ? gizliGrupEtiketi(gi) : g.etiket;
            return (
              <li key={g.anahtar} className="trm-grup" data-acik={acik ? 'true' : undefined}>
                <button type="button" className="trm-grup-cip" aria-expanded={acik} onClick={() => grupTikla(g.anahtar)}>
                  <span className="trm-grup-ad">{ad}</span>
                  <span className="trm-grup-sayi" aria-label={`${g.sekmeler.length} terminal`}>{g.sekmeler.length}</span>
                </button>
                {acik && (
                  <ul className="trm-sekmeler" aria-label={`${ad} terminalleri`}>
                    {g.sekmeler.map((t, i) => {
                      const sekmeAdi = gizli ? gizliSekmeEtiketi(i) : t.etiket;
                      return (
                        <li key={t.termId} className="trm-sekme-ogesi" data-tur={t.tur} aria-current={t.termId === etkin.termId ? 'true' : undefined}>
                          <button type="button" onClick={() => sekmeTikla(t.termId)}>
                            <span className="trm-sekme-ad">{sekmeAdi}</span>
                          </button>
                          <button type="button" className="trm-sekme-kapat" aria-label={`${sekmeAdi} sekmesini kapat`}
                            title={t.tur === 'kabuk' ? 'Kabuğu sonlandır' : 'Sekmeyi kapat (oturum sürer)'}
                            onClick={() => (t.tur === 'kabuk' ? void kabuguKapat(t.termId) : claudeKapat(t.termId))}>×</button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        <YeniTerminalMenusu kapali={gizli} mesgul={acilis} varsayilan={acikGrup?.sekmeler[0]?.hedef ?? null}
          acildi={acildi} hata={setHata} />
        {ayirma !== undefined && <AyirmaDugmesi ayirma={ayirma} />}
      </div>
      {hata !== null && <p className="hata" role="alert">{hata}</p>}
      {eylem.hata !== null && <p className="hata" role="alert">{eylem.hata}</p>}
      {onay.kutu}
      {eylem.bellekKutusu}
      {bos && (
        <p className="trm-bos" role="status">
          {gizli ? 'Kayıt modunda terminal kapalı.' : acilis ? 'Kabuk açılıyor…'
            : bellekAtlandi ? BELLEK_ATLANDI_METNI : 'Açık terminal yok. “+” ile yeni terminal aç.'}
        </p>
      )}
      <div className="trm-gorunum-govde" hidden={bos}>
        {claude.liste.map((t) => (
          <div key={t.termId} className="trm-panel-kap" hidden={t.termId !== etkin.termId}>
            <TerminalPaneli sekme={t} gorunur={t.termId === etkin.termId} odak={claude.odak} odakAlir={claude.odakHedefi === t.termId}
              surdur={() => void eylem.surdur(t, t.termId)} tekrarAc={() => void eylem.tekrarAc(t)}
              {...(yuzeyKur === undefined ? {} : { yuzeyKur })} />
          </div>
        ))}
        {kabuk.liste.map((t) => (
          <div key={t.termId} className="trm-panel-kap" hidden={t.termId !== etkin.termId}>
            <KabukPaneli sekme={t} gorunur={t.termId === etkin.termId} odak={kabuk.odak} yenidenAc={() => void kabuguYenidenAc(t)}
              {...(kabukYuzeyKur === undefined ? {} : { yuzeyKur: kabukYuzeyKur })} />
          </div>
        ))}
      </div>
    </div>
  );
}
