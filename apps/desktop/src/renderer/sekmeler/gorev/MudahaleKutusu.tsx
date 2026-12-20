// Süren göreve müdahale: `gorev.mesaj` (ara mesaj, yalnız Claude; iş durmaz) ve `gorev.yonlendir` (durdur ve yönlendir).
// Renderer yalnız kimlik/metin gönderir; yol seçimi ve kapılar host'ta.
import { useId, useState } from 'react';
import { GOREV_HATA_KODLARI, GOREV_YANIT_SINIRI, GorevMesajSonucuSemasi, GorevYonlendirSonucuSemasi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { YineDeCalistirKutusu, yineGerekliMi, type YineBekleyen } from '../../ortak/YineDeCalistir.js';
import { araMesajGonderilebilirMi, mudahaleEdilebilirMi, type GorevKaydi } from './gorevDurumu.js';
import { BOS_MODEL_EFFORT, ModelEffortSecimi, modelEffortGecerliMi, modelEffortParams, type ModelEffortDegeri } from './ModelEffortSecimi.js';

const YONLENDIR_SONUCLARI = {
  canli: 'Tur kesildi; yönlendirme aynı oturuma iletildi.',
  yeni_kosu: 'Koşu durduruldu; mesajınla aynı konuşmadan sürüyor.',
} as const;

export function MudahaleKutusu({ g }: { g: GorevKaydi }) {
  const { istemci, kayitModu } = useOfis();
  const kimlik = useId();
  const [metin, setMetin] = useState('');
  const [secim, setSecim] = useState<ModelEffortDegeri>(BOS_MODEL_EFFORT);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [yine, setYine] = useState<{ bekleyen: YineBekleyen; mesaj: string } | null>(null);
  // Host bu koşuda ara mesajı desteklemiyorsa (komut koşusu, özel görev) düğme bu koşu için gizlenir; kutu koşu başına yeniden kurulur.
  const [araMesajYok, setAraMesajYok] = useState(false);
  if (!mudahaleEdilebilirMi(g) || g.sonRunId === null) return null;
  const kosuId = g.sonRunId;
  const araMesaj = araMesajGonderilebilirMi(g) && !kayitModu && !araMesajYok;
  const bos = metin.trim() === '';

  function sinirAsildi(mesaj: string): boolean {
    if (mesaj.trim().length <= GOREV_YANIT_SINIRI) return false;
    setHata(`Mesaj en çok ${GOREV_YANIT_SINIRI} karakter olabilir; kısalt.`);
    return true;
  }

  async function araMesajGonder() {
    if (bos || sinirAsildi(metin)) return;
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    const s = await istemci.cagir('gorev.mesaj', { gorevId: g.gorevId, kosuId, mesaj: metin.trim() }, GorevMesajSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) {
      setMetin('');
      setBilgi('Ara mesaj iletildi; iş durmadan sürüyor.');
    } else {
      if (s.kod === GOREV_HATA_KODLARI.mesajDesteklenmiyor) setAraMesajYok(true);
      setHata(hataMetni(s));
    }
  }

  async function yonlendir(mesaj: string, yineDeCalistir: boolean) {
    if (mesaj.trim() === '' || sinirAsildi(mesaj)) return;
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    const s = await istemci.cagir('gorev.yonlendir', {
      gorevId: g.gorevId, kosuId, mesaj: mesaj.trim(), ...modelEffortParams(secim), ...(yineDeCalistir ? { yineDeCalistir: true } : {}),
    }, GorevYonlendirSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) {
      setYine(null);
      setMetin('');
      setSecim(BOS_MODEL_EFFORT);
      setBilgi(YONLENDIR_SONUCLARI[s.veri.yol]);
    } else if (yineGerekliMi(s.kod)) {
      setYine({ bekleyen: { kod: s.kod, mesaj: s.mesaj }, mesaj });
    } else {
      setHata(s.kod === GOREV_HATA_KODLARI.devamEdilemez ? s.mesaj : hataMetni(s));
    }
  }

  return (
    <form className="yanit-kutusu mudahale-kutusu" onSubmit={(e) => { e.preventDefault(); void yonlendir(metin, false); }}>
      <label htmlFor={`${kimlik}-mesaj`}>Süren işe mesaj</label>
      <textarea
        id={`${kimlik}-mesaj`} rows={2} maxLength={GOREV_YANIT_SINIRI} value={metin} disabled={mesgul}
        placeholder="Örn. testleri de çalıştır" onChange={(e) => setMetin(e.target.value)}
      />
      <ModelEffortSecimi
        calisanId={g.calisanId} deger={secim} onDegis={setSecim} pasif={mesgul}
        yardim="Model ya da düşünme değişirse koşu yeniden başlatılır."
      />
      {yine !== null && (
        <YineDeCalistirKutusu bekleyen={yine.bekleyen} mesgul={mesgul} onOnay={() => void yonlendir(yine.mesaj, true)} onVazgec={() => setYine(null)} />
      )}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {bilgi !== null && <p role="status" className="ipucu">{bilgi}</p>}
      <div className="satir-dugmeler">
        {araMesaj && (
          <button type="button" disabled={mesgul || bos} onClick={() => void araMesajGonder()}>Ara mesaj gönder</button>
        )}
        <button type="submit" className="ikincil" disabled={mesgul || bos || !modelEffortGecerliMi(secim)}>Durdur ve yönlendir</button>
      </div>
    </form>
  );
}
