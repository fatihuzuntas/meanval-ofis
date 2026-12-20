import { useEffect, useId, useRef, useState } from 'react';
import {
  BITMIS_PROC_DURUMLARI, CalistirLogSonucuSemasi, CalistirProfillerSonucuSemasi, ProcDurumuSemasi,
  RepoKlonlaCalistirParamsSemasi, RepoKlonlaCalistirSonucuSemasi,
  type CalistirProfillerSonucu, type ProcDurumu, type RepoKlonlaCalistirSonucu,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { KLON_CAKISMA_METINLERI } from '../../durum/hataMetinleri.js';
import { hataMetni } from '../../durum/istemci.js';
import { ComposePortlari } from './ComposePortlari.js';

const SUREC_ADLARI = {
  basliyor: 'Başlıyor', hazir: 'Hazır', saglikli: 'Sağlıklı', yanitsiz: 'Yanıtsız',
  durdu: 'Durdu', coktu: 'Çöktü', sahipsiz: 'Sahipsiz',
} as const;
const KLON_ADLARI = {
  calisiyor: 'Başlatıldı', kurulum_gerekli: 'Kurulum gerekli', profil_yok: 'Çalıştırma profili bulunamadı',
  cakisma: 'Hedef klasör dolu', klon_hatasi: 'Klon başarısız', calistirma_hatasi: 'Başlatılamadı',
} as const;

function Log({ surec }: { surec: ProcDurumu }) {
  const { istemci } = useOfis();
  const [tur, setTur] = useState(0);
  useEffect(() => {
    if (BITMIS_PROC_DURUMLARI.has(surec.durum)) return;
    const zaman = window.setInterval(() => setTur(n => n + 1), 2000);
    return () => window.clearInterval(zaman);
  }, [surec.durum]);
  const log = useVeri(() => istemci.cagir('calistir.log', { procId: surec.procId, satir: 200 }, CalistirLogSonucuSemasi),
    `${surec.procId}:${surec.durum}:${tur}`);
  return <div>
    {log.hata && <p role="alert" className="hata">{log.hata}</p>}
    {log.veri?.kesik && <p className="ipucu">Son 200 satıra kadar</p>}
    <pre className="pano-log" aria-label="Çalıştırma logu" tabIndex={0}>
      {log.veri?.satirlar.join('\n') || 'Log boş'}
    </pre>
  </div>;
}

export function CalistirKarti({ projeId, yerel, repo, yenile }: {
  projeId: string; yerel: boolean; repo: string | null; yenile(): void;
}) {
  const { istemci, olaylar } = useOfis();
  const [veri, setVeri] = useState<CalistirProfillerSonucu | null>(null);
  const [surecler, setSurecler] = useState<ProcDurumu[]>([]);
  const [acik, setAcik] = useState(false);
  const [profilId, setProfilId] = useState('');
  const [log, setLog] = useState<string | null>(null);
  const [klon, setKlon] = useState<RepoKlonlaCalistirSonucu | null>(null);
  const [hedefAd, setHedefAd] = useState('');
  const [klonHedefi, setKlonHedefi] = useState<string>();
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const kilit = useRef(false);
  const profilAlanId = useId();
  const hedefAlanId = useId();
  const yerelde = yerel || (klon?.yerelYol != null && klon.durum !== 'cakisma');

  function surecGuncelle(d: ProcDurumu) {
    setSurecler(onceki => [d, ...onceki.filter(s => s.procId !== d.procId)]);
  }

  useEffect(() => olaylar.dinle(o => {
    if (!acik || o.type !== 'calistir.durum' || o['projeId'] !== projeId) return;
    void istemci.cagir('calistir.profiller', { projeId }, CalistirProfillerSonucuSemasi)
      .then(s => { if (s?.ok) setSurecler(s.veri.surecler); });
  }), [acik, istemci, olaylar, projeId]);

  async function islem(fn: () => Promise<void>) {
    if (kilit.current) return;
    kilit.current = true;
    setMesgul(true);
    setHata(null);
    try { await fn(); } finally {
      kilit.current = false;
      setMesgul(false);
    }
  }

  async function baslat(id: string) {
    const s = await istemci.cagir('calistir.baslat', { projeId, profilId: id }, ProcDurumuSemasi);
    if (s?.ok) surecGuncelle(s.veri);
    else if (s) setHata(hataMetni(s));
  }

  async function profilleriAc(tekseBaslat: boolean) {
    setAcik(true);
    const s = await istemci.cagir('calistir.profiller', { projeId }, CalistirProfillerSonucuSemasi);
    if (s === null) return;
    if (!s.ok) { setHata(hataMetni(s)); return; }
    setVeri(s.veri);
    setSurecler(s.veri.surecler);
    const ilk = s.veri.profiller[0];
    if (ilk === undefined) return;
    setProfilId(onceki => s.veri.profiller.some(p => p.id === onceki) ? onceki : ilk.id);
    if (tekseBaslat && s.veri.profiller.length === 1 &&
        !s.veri.surecler.some(p => p.profilId === ilk.id && !BITMIS_PROC_DURUMLARI.has(p.durum))) await baslat(ilk.id);
  }

  async function klonla(yeniAd?: string) {
    const p = RepoKlonlaCalistirParamsSemasi.safeParse({ projeId, repo, ...(yeniAd === undefined ? {} : { hedefAd: yeniAd }) });
    if (!p.success) { setHata('Repo veya hedef klasör adı geçersiz.'); return; }
    setAcik(true);
    const s = await istemci.cagir('repo.klonlaCalistir', p.data, RepoKlonlaCalistirSonucuSemasi);
    if (s === null) return;
    if (!s.ok) { setHata(hataMetni(s)); return; }
    setKlon(s.veri);
    if (s.veri.durum !== 'cakisma' && s.veri.yerelYol !== null) setKlonHedefi(yeniAd);
    setHedefAd(s.veri.oneriAd ?? '');
    if (s.veri.proc) surecGuncelle(s.veri.proc);
    if (s.veri.yeniKlon) yenile();
  }

  async function durdur(procId: string) {
    const s = await istemci.cagir('calistir.durdur', { procId }, ProcDurumuSemasi);
    if (s?.ok) surecGuncelle(s.veri);
    else if (s) setHata(hataMetni(s));
  }

  const kurulumGerekli = klon?.durum === 'kurulum_gerekli';
  const uzaktanBaslat = !yerelde || kurulumGerekli;
  const seciliCalisiyor = surecler.some(s => s.profilId === profilId && !BITMIS_PROC_DURUMLARI.has(s.durum));
  return (
    <div className="pano-calistir">
      <div className="satir-dugmeler">
        {uzaktanBaslat && acik && <button type="button" className="ikincil" onClick={() => setAcik(false)}>Kapat</button>}
        {uzaktanBaslat
          ? <button type="button" disabled={mesgul || repo === null} onClick={() => void islem(() => klonla(klonHedefi))}>
              {kurulumGerekli ? 'Kurulumu yeniden denetle' : 'Klonla ve çalıştır'}
            </button>
          : <>
              {!acik && <button type="button" disabled={mesgul} onClick={() => void islem(() => profilleriAc(true))}>Çalıştır</button>}
              <button type="button" className="ikincil" disabled={mesgul} aria-expanded={acik}
                onClick={() => acik ? setAcik(false) : void islem(() => profilleriAc(false))}>{acik ? 'Kapat' : 'Profiller ve loglar'}</button>
            </>}
      </div>
      {hata && <p className="hata" role="alert">{hata}</p>}
      {acik && <>
        {klon && <p role="status">{KLON_ADLARI[klon.durum]}{klon.hata ? ` · ${klon.hata}` : ''}</p>}
        {klon?.cakismaNedeni && <p className="ipucu">{KLON_CAKISMA_METINLERI[klon.cakismaNedeni]}</p>}
        {klon?.kurulum && <>
          <ul>{klon.kurulum.nedenler.map(neden => <li key={neden}>{neden}</li>)}</ul>
          <pre>{klon.kurulum.komut}</pre>
        </>}
        {klon?.durum === 'cakisma' && <form onSubmit={e => { e.preventDefault(); void islem(() => klonla(hedefAd)); }}>
          <label htmlFor={hedefAlanId}>Yeni klasör adı</label>
          <input id={hedefAlanId} value={hedefAd} onChange={e => setHedefAd(e.target.value)} required />
          <button type="submit" disabled={mesgul}>Yeni adla klonla ve çalıştır</button>
        </form>}
        {veri?.uyarilar.map((u, i) => <p key={i} className="ipucu">{u}</p>)}
        {yerelde && !kurulumGerekli && (veri === null ?
          <button type="button" disabled={mesgul} onClick={() => void islem(() => profilleriAc(false))}>Profilleri göster</button> :
          veri.profiller.length === 0 ? <p>Çalıştırma profili bulunamadı.</p> :
            <div>
              <label htmlFor={profilAlanId}>Çalıştırma profili</label>
              <select id={profilAlanId} value={profilId} onChange={e => setProfilId(e.target.value)}>
                {veri.profiller.map(p => <option key={p.id} value={p.id}>{p.ad}</option>)}
              </select>
              <button type="button" disabled={mesgul || !profilId || seciliCalisiyor}
                onClick={() => void islem(() => baslat(profilId))}>Çalıştır</button>
            </div>)}
        {surecler.map(s => <div key={s.procId} className="pano-surec">
          <p role="status">
            <span className="rozet">{SUREC_ADLARI[s.durum]}</span>
            {s.port !== null && ` · ${s.dinlenenPortlar.includes(s.port) ? 'Port' : 'Atanan port'} ${s.port}`}
          </p>
          <div className="satir-dugmeler">
            {!BITMIS_PROC_DURUMLARI.has(s.durum) && <button type="button" disabled={mesgul}
              onClick={() => void islem(() => durdur(s.procId))}>Durdur</button>}
            <button type="button" aria-expanded={log === s.procId} onClick={() => setLog(log === s.procId ? null : s.procId)}>Log</button>
          </div>
          {!BITMIS_PROC_DURUMLARI.has(s.durum) && <ComposePortlari procId={s.procId} />}
          {log === s.procId && <Log key={s.procId} surec={s} />}
        </div>)}
      </>}
    </div>
  );
}
