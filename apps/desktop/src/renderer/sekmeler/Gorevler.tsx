// Görevler sekmesi: host görev görüntüsü (`gorev.liste`, varsa) + olay akışı (plan §13). `terminal` verilince
// solda terminal oturumları + görev kartları, sağda seçili gömülü Claude terminali (sekmeli).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TerminalListeSonucuSemasi } from '@ofis/contracts';
import { GmPlanKarti, GorevKime, planAdimlari, planOlayOzeti, type GmGorevi } from './GmPlanKarti.js';
import { useModRev, useOfis, useOlaySurumu, useVeri } from '../durum/baglam.js';
import { GorevKarti } from './gorev/GorevKarti.js';
import { gorevAktifMi, gorevKayitlari, gorevRozeti } from './gorev/gorevDurumu.js';
import { BosDurum } from '../tasarim/Durum.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { aramaAktifMi, aramaEslesir, aramaSozcukleri } from '../ortak/arama.js';
import { Gecmis, useTerminalEylemleri, useTerminalGizli } from './terminal/Gecmis.js';
import { hedefAdi, TerminalPaneli, type TerminalSekmeleriEkle } from './terminal/TerminalPaneli.js';
import { claudeSekmesi } from './terminal/TerminalGorunumu.js';
import { CLAUDE_BASLIGI } from './terminal/YeniTerminalMenusu.js';

export interface GorevlerOzellikleri {
  terminal?: TerminalSekmeleriEkle | undefined;
  /** Görevler sekmesi ekranda mı (terminal odağı ve boyut için). */
  gorunur?: boolean | undefined;
  /** Terminal görünümü açık: aynı termId'ye ikinci abonelik olmasın diye hiçbir panel kurulmaz. */
  terminalBaska?: boolean | undefined;
  /** Terminaller ayrık pencerede: panel alanında not ve "Öne getir" (sekme tıklaması o oturumu öne getirir). */
  terminalAyrik?: TerminalAyrik | undefined;
}

export interface TerminalAyrik {
  oneGetir(termId?: string): void;
}

export function Gorevler({ terminal, gorunur = true, terminalBaska = false, terminalAyrik }: GorevlerOzellikleri) {
  const { istemci, kayitModu } = useOfis();
  const rev = useModRev(istemci);
  return <GorevlerIcerigi key={`${rev}:${String(kayitModu)}`} terminal={terminal} gorunur={gorunur} terminalBaska={terminalBaska} terminalAyrik={terminalAyrik} />;
}

interface IcerikOzellikleri {
  terminal: TerminalSekmeleriEkle | undefined;
  gorunur: boolean;
  terminalBaska: boolean;
  terminalAyrik: TerminalAyrik | undefined;
}

function GorevlerIcerigi({ terminal, gorunur, terminalBaska, terminalAyrik }: IcerikOzellikleri) {
  const { olaylar, kayitModu } = useOfis();
  const [arama, setArama] = useState('');
  const [kimeAcik, setKimeAcik] = useState(false);
  const [planlar, setPlanlar] = useState<readonly GmGorevi[]>([]);
  const surum = useOlaySurumu(olaylar);
  const gorevler = useMemo(() => gorevKayitlari(olaylar.olaylar, olaylar.uzlastirma), [olaylar, surum]);
  const aktifSayisi = gorevler.filter(gorevAktifMi).length;
  const kayitlar = new Map(gorevler.map((g) => [g.gorevId, g]));
  const uzlasanlar = new Map((olaylar.uzlastirma?.gorevler ?? []).map((u) => [u.gorevId, u]));
  // Hem bu sekmedeki GorevKime hem alt bardaki Composer'dan gelen GM planları birleştirilir (d7 Gorevler.tsx:35).
  const planGorunumleri = new Map<string, GmGorevi>([...olaylar.planlar, ...planlar.map((p) => [p.gorevId, p] as const)]);
  const gorevIdleri = new Set([...kayitlar.keys(), ...planGorunumleri.keys()]);
  // Kayıt modunda çalışan/proje kartta da gizli; aramada da kullanılmaz.
  const sozcukler = aramaSozcukleri(arama);
  const gorunenIdler = [...gorevIdleri].filter((id) => {
    const g = kayitlar.get(id);
    const plan = planGorunumleri.get(id);
    const ozet = plan?.ozet ?? planOlayOzeti(olaylar.olaylar, id) ?? uzlasanlar.get(id)?.planOzeti ?? null;
    return aramaEslesir(sozcukler, [
      id, ozet, g === undefined ? 'plan bekliyor' : gorevRozeti(g).etiket,
      ...(kayitModu || g === undefined ? [] : [g.calisanId, g.projeId]),
    ]);
  });
  const baslik = (
    <div className="sekme-basligi"><h2>Görevler</h2><span className="ipucu">{aktifSayisi} aktif · {gorevler.length} görev{aramaAktifMi(arama) ? ` · ${gorunenIdler.length} eşleşen` : ''}</span></div>
  );
  const govde = (
    <>
      <AramaKutusu deger={arama} degisti={setArama} ad="Görevlerde ara" sonuc={aramaAktifMi(arama) ? gorunenIdler.length : undefined} />
      <details className="t-acilir" onToggle={(e) => setKimeAcik(e.currentTarget.open)}>
        <summary>Kime görev verilsin?</summary>
        {kimeAcik && <GorevKime onTerminal={terminal?.ac} onPlan={(plan) => {
          olaylar.planEkle(plan);
          setPlanlar((onceki) => [plan, ...onceki.filter((p) => p.gorevId !== plan.gorevId)]);
        }} />}
      </details>
      {gorevler.length === 0 && planGorunumleri.size === 0 && <BosDurum ikon="kutu" metin="Bu oturumda henüz görev yok." />}
      {aramaAktifMi(arama) && gorevIdleri.size > 0 && gorunenIdler.length === 0 && <BosDurum metin="Eşleşen yok" />}
      <ul className="gorev-listesi">
        {gorunenIdler.map((id) => {
          const g = kayitlar.get(id);
          const uz = uzlasanlar.get(id);
          const olayAdaylari = planAdimlari(olaylar.olaylar, id);
          const adaylar = olayAdaylari.length > 0 ? olayAdaylari : (uz?.planAdimlari ?? []);
          const ozet = planOlayOzeti(olaylar.olaylar, id) ?? uz?.planOzeti ?? null;
          return g === undefined || g.durum === 'plan_bekliyor'
            ? <GmPlanKarti key={id} gorevId={id} plan={planGorunumleri.get(id)} adaylar={adaylar} ozet={ozet} />
            : <GorevKarti key={id} g={g} onTerminal={terminal?.ac} />;
        })}
      </ul>
    </>
  );
  if (terminal === undefined) return <div className="sekme-icerigi">{baslik}{govde}</div>;
  // Büyük görünüm yalnız seçili bir terminal varken; CSS sahneyi, başlığı ve yan listeyi bu işaretle gizler.
  const buyuk = terminal.buyuk && terminal.liste.some((t) => t.termId === terminal.secili);
  return (
    <div className="sekme-icerigi trm-sekme" data-buyuk={buyuk ? 'true' : undefined}>
      {baslik}
      <TerminalAlani terminal={terminal} gorunur={gorunur} terminalBaska={terminalBaska} terminalAyrik={terminalAyrik}>{govde}</TerminalAlani>
    </div>
  );
}

/** Genel "Claude" başlıklı sekme Görevler şeridinde proje adıyla görünür (birden çok canlı oturum ayırt edilsin). */
function sekmeEtiketi(t: { baslik: string; hedef: Parameters<typeof hedefAdi>[0] }): string {
  return t.baslik === CLAUDE_BASLIGI ? hedefAdi(t.hedef) : t.baslik;
}

/** Sol: terminal oturumları ve (çocuk olarak) görev kartları; sağ: terminal sekmeleri ve seçili panel. */
function TerminalAlani({ terminal, gorunur, terminalBaska, terminalAyrik, children }: IcerikOzellikleri & { terminal: TerminalSekmeleriEkle; children: ReactNode }) {
  const { istemci } = useOfis();
  const kayitModu = useTerminalGizli();
  const [tazele, setTazele] = useState(0);
  const liste = useVeri(
    () => istemci.cagir('terminal.liste', {}, TerminalListeSonucuSemasi),
    // Terminal başka yerdeyken açılan oturumlar, panel geri gelince (görünüm/ayrık pencere kapanınca) yeniden eklenir.
    `terminal.liste:${tazele}:${String(terminalBaska)}:${terminal.liste.map((t) => t.termId).join(',')}`, !kayitModu,
  );
  const eylem = useTerminalEylemleri(terminal, () => setTazele((n) => n + 1));
  const bilinen = useRef(new Set<string>());
  // Oturum bitince ya da kesilince liste tazelenir; ekranda açıkken ara ara da.
  useEffect(() => window.ofis.terminalDinle?.((c) => {
    if (c.tur === 'terminal.durum') setTazele((n) => n + 1);
    // Telefonun açtığı oturum: bilinmeyen termId'li sahne çerçevesi listeyi tazeler (bir kez; sonraki çerçeveler bilinir).
    else if (c.tur === 'terminal.sahne' && !bilinen.current.has(c.termId)) {
      bilinen.current.add(c.termId);
      setTazele((n) => n + 1);
    }
  }), []);
  useEffect(() => {
    if (!gorunur || kayitModu) return;
    const t = setInterval(() => setTazele((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, [gorunur, kayitModu]);
  // Canlı oturumlar sekme olarak geri gelir (yeniden başlatma sonrası boş şerit); × ile kapatılanları hook atlar.
  const oturumlar = liste.veri?.oturumlar;
  const { ekle, kapaliMi } = terminal;
  useEffect(() => {
    if (kayitModu || oturumlar === undefined) return;
    const canli = oturumlar.filter((o) => o.durum === 'canli' && !kapaliMi(o.termId)).map(claudeSekmesi);
    if (canli.length > 0) ekle(canli);
  }, [oturumlar, ekle, kapaliMi, kayitModu]);
  const secili = terminal.liste.find((t) => t.termId === terminal.secili) ?? null;
  return (
    <div className="trm-duzen">
      <div className="trm-sol" hidden={terminal.buyuk && secili !== null}>
        <Gecmis sekmeler={terminal} oturumlar={liste.veri?.oturumlar ?? []} eylem={eylem} secili={secili} />
        {children}
      </div>
      <div className={terminal.liste.length > 0 && terminalAyrik === undefined ? 'trm-sag trm-dolu' : 'trm-sag'}>
        {/* Büyütülmüşken sol sütun (Geçmiş) gizli: bellek onayı burada sorulur. */}
        {terminal.buyuk && secili !== null && eylem.bellekKutusu}
        {terminalAyrik !== undefined && (
          <p className="trm-bos" role="status">
            Terminaller ayrı pencerede · <button type="button" className="ikincil kucuk" onClick={() => terminalAyrik.oneGetir()}>Öne getir</button>
          </p>
        )}
        {terminal.liste.length === 0 && terminalAyrik !== undefined ? null : terminal.liste.length === 0
          ? <p className="trm-bos">{kayitModu ? 'Kayıt modunda terminal kapalı.' : 'Soru kutusuna yaz ve Enter’a bas: proje klasöründe gerçek Claude terminali burada açılır.'}</p>
          : (
            <>
              <ul className="trm-sekmeler" aria-label="Açık terminaller">
                {terminal.liste.map((t, i) => (
                  <li key={t.termId} className="trm-sekme-ogesi" aria-current={t.termId === terminal.secili ? 'true' : undefined}>
                    <button type="button" onClick={() => { terminal.sec(t.termId); terminalAyrik?.oneGetir(t.termId); }}>
                      <span className="trm-sekme-ad">{kayitModu ? `Terminal ${i + 1}` : sekmeEtiketi(t)}</span>
                    </button>
                    <button type="button" className="trm-sekme-kapat" aria-label={kayitModu ? `Terminal ${i + 1} sekmesini kapat` : `${sekmeEtiketi(t)} sekmesini kapat`}
                      title="Sekmeyi kapat (oturum sürer)" onClick={() => terminal.kapat(t.termId)}>×</button>
                  </li>
                ))}
              </ul>
              {!terminalBaska && terminal.liste.map((t) => (
                <div key={t.termId} className="trm-panel-kap" hidden={t.termId !== terminal.secili}>
                  <TerminalPaneli sekme={t} gorunur={gorunur && t.termId === terminal.secili} odak={terminal.odak} odakAlir={terminal.odakHedefi === t.termId}
                    buyuk={terminal.buyuk} buyukDegistir={terminal.buyukAyarla}
                    surdur={() => void eylem.surdur(t, t.termId)} tekrarAc={() => void eylem.tekrarAc(t)} />
                </div>
              ))}
            </>
          )}
      </div>
    </div>
  );
}
