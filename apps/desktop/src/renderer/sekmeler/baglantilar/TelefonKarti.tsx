// Telefon (Meanval Cep) kartı: Mac anahtarı, QR ile eşleme, SAS onayı ve cihaz iptali.
// Eşleme kodu yalnız QR metninde durur; sekme kapanınca süren eşleme iptal edilmez (host 5 dk'da düşürür).
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import {
  MobilAnahtarHazirlaSonucuSemasi, MobilDurumSonucuSemasi, MobilEslemeBaslatSonucuSemasi,
  MobilEslemeDurumSonucuSemasi, MobilTamamSonucuSemasi, type MobilDurumSonucu,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { zamanMetni } from '../../ortak/bicim.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { HEDEF } from './baglantiDurumu.js';
import { SonucSatiri } from './CoolifyKarti.js';
import { TELEFON, TELEFON_ESLEME_SONUCU, type FormSonucu } from './metinler.js';
import { QrKod } from './QrKod.js';
import {
  eslemeBaslatilabilirMi, KART_ETIKETI, KART_TONU, kalanSure, kartIpucu, kisaAnahtar, KOPRU_TONU, kopruEtiketi,
  sasBicimi, telefonHataMetni, telefonKartDurumu,
} from './telefonDurumu.js';

export const DURUM_YOKLAMA_MS = 5000;
export const ESLEME_YOKLAMA_MS = 1000;

export interface MobilOkuma {
  durum: MobilDurumSonucu | null;
  hata: string | null;
  yenile(): void;
}

/** `mobil.durum` okuyucusu; aralık null ise yalnız açılışta ve yenilemede okur. */
export function useMobilDurum(aralikMs: number | null): MobilOkuma {
  const { istemci } = useOfis();
  const [durum, setDurum] = useState<MobilDurumSonucu | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [sayac, setSayac] = useState(0);
  useEffect(() => {
    let bitti = false;
    let mesgul = false;
    const oku = () => {
      if (mesgul) return;
      mesgul = true;
      void istemci.cagir('mobil.durum', {}, MobilDurumSonucuSemasi).then((s) => {
        mesgul = false;
        if (bitti || s === null) return;
        if (!s.ok) return setHata(telefonHataMetni(s));
        setHata(null);
        // Aynı yanıtta yeniden çizim yok.
        setDurum((eski) => (eski !== null && JSON.stringify(eski) === JSON.stringify(s.veri) ? eski : s.veri));
      });
    };
    oku();
    const t = aralikMs === null ? null : setInterval(oku, aralikMs);
    return () => {
      bitti = true;
      if (t !== null) clearInterval(t);
    };
  }, [istemci, aralikMs, sayac]);
  return { durum, hata, yenile: () => setSayac((n) => n + 1) };
}

/** Pano yoksa düğme çizilmez; yalnız açık anahtar kopyalanır. */
function Kopyala({ metin, etiket }: { metin: string; etiket: string }) {
  const pano = typeof navigator === 'undefined' ? undefined : navigator.clipboard as Clipboard | undefined;
  if (pano === undefined) return null;
  return <button type="button" className="ikincil kucuk" aria-label={`${etiket} kopyala`}
    onClick={() => void pano.writeText(metin).catch(() => undefined)}>Kopyala</button>;
}

function MacAnahtari({ anahtar, yenile }: { anahtar: string | null; yenile(): void }) {
  const { istemci } = useOfis();
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  const [mesgul, setMesgul] = useState(false);
  async function hazirla() {
    setMesgul(true);
    setSonuc(null);
    const s = await istemci.cagir('mobil.anahtarHazirla', {}, MobilAnahtarHazirlaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    setSonuc(s.ok ? { ok: true, metin: TELEFON.anahtarHazir } : { ok: false, metin: telefonHataMetni(s) });
    if (s.ok) yenile();
  }
  return (
    <div id={HEDEF.telefonAnahtar}>
      <h5>{TELEFON.anahtarBaslik}</h5>
      {anahtar === null ? (
        <button type="button" disabled={mesgul} onClick={() => void hazirla()}>{TELEFON.anahtarHazirla}</button>
      ) : (
        <div className="satir-dugmeler">
          <code className="t-kesik" title={anahtar}>{kisaAnahtar(anahtar)}</code>
          <Kopyala metin={anahtar} etiket="Mac anahtarını" />
        </div>
      )}
      <p className="t-meta">{TELEFON.anahtarAciklama}</p>
      <SonucSatiri sonuc={sonuc} />
    </div>
  );
}

interface SurenEsleme {
  eslemeId: string;
  qrMetni: string;
  bitis: number;
  sas: string | null;
}

function Esleme({ baslatilabilir, eslesik, yenile }: { baslatilabilir: boolean; eslesik: boolean; yenile(): void }) {
  const { istemci } = useOfis();
  const [esleme, setEsleme] = useState<SurenEsleme | null>(null);
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  const [basarisiz, setBasarisiz] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [simdi, setSimdi] = useState(() => Date.now());
  const bitisRef = useRef(0);
  const sasRef = useRef<HTMLDivElement>(null);
  const yenileOlay = useEffectEvent(() => yenile());

  const eslemeId = esleme?.eslemeId ?? null;
  useEffect(() => {
    if (eslemeId === null) return;
    let bitti = false;
    let yoklaniyor = false;
    const kapat = (s: FormSonucu, hatali: boolean) => {
      bitti = true;
      clearInterval(yoklama);
      clearInterval(saat);
      setEsleme(null);
      setBasarisiz(hatali);
      setSonuc(s);
    };
    const saat = setInterval(() => {
      const t = Date.now();
      setSimdi(t);
      // Süre dolunca QR hemen gizlenir; host yanıtını beklemez.
      if (t >= bitisRef.current) kapat({ ok: false, metin: TELEFON_ESLEME_SONUCU.suresi_doldu }, true);
    }, 1000);
    const yoklama = setInterval(() => {
      if (yoklaniyor) return;
      yoklaniyor = true;
      void istemci.cagir('mobil.eslemeDurum', { eslemeId }, MobilEslemeDurumSonucuSemasi).then((s) => {
        yoklaniyor = false;
        if (bitti || s === null) return;
        if (!s.ok) {
          if (s.kod === 'esleme_yok') kapat({ ok: false, metin: telefonHataMetni(s) }, true);
          return; // geçici hata: yoklama sürer
        }
        const d = s.veri;
        if (d.durum === 'bekliyor' || d.durum === 'sas') {
          bitisRef.current = d.bitis;
          const sas = d.durum === 'sas' ? (d.sas ?? null) : null;
          setEsleme((e) => (e === null || e.eslemeId !== eslemeId || (e.sas === sas && e.bitis === d.bitis) ? e : { ...e, sas, bitis: d.bitis }));
          return;
        }
        if (d.durum === 'tamam') {
          kapat({ ok: true, metin: TELEFON.eslesti }, false);
          yenileOlay();
          return;
        }
        kapat({ ok: false, metin: TELEFON_ESLEME_SONUCU[d.durum] }, true);
      });
    }, ESLEME_YOKLAMA_MS);
    return () => {
      bitti = true;
      clearInterval(yoklama);
      clearInterval(saat);
    };
  }, [eslemeId, istemci]);

  // SAS göründüğünde odak, kaybolan QR düğmesinden SAS bölümüne taşınır.
  const sasVar = esleme?.sas != null;
  useEffect(() => {
    if (!sasVar) return;
    const aktif = document.activeElement;
    if (aktif === null || aktif === document.body) sasRef.current?.focus();
  }, [sasVar]);

  async function baslat() {
    setMesgul(true);
    setSonuc(null);
    const s = await istemci.cagir('mobil.eslemeBaslat', {}, MobilEslemeBaslatSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setBasarisiz(true);
      return setSonuc({ ok: false, metin: telefonHataMetni(s) });
    }
    bitisRef.current = s.veri.bitis;
    setSimdi(Date.now());
    setEsleme({ ...s.veri, sas: null });
  }

  async function vazgec() {
    if (esleme === null) return;
    const id = esleme.eslemeId;
    setEsleme(null);
    setBasarisiz(true);
    const s = await istemci.cagir('mobil.eslemeIptal', { eslemeId: id }, MobilTamamSonucuSemasi);
    if (s === null) return;
    setSonuc(s.ok ? { ok: true, metin: TELEFON_ESLEME_SONUCU.iptal } : { ok: false, metin: telefonHataMetni(s) });
  }

  async function onayla() {
    if (esleme === null || esleme.sas === null || mesgul) return;
    const { eslemeId: id, sas } = esleme;
    setMesgul(true);
    const s = await istemci.cagir('mobil.eslemeOnayla', { eslemeId: id, sas }, MobilTamamSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) {
      setEsleme(null);
      setBasarisiz(false);
      setSonuc({ ok: true, metin: TELEFON.eslesti });
      yenile();
      return;
    }
    setSonuc({ ok: false, metin: telefonHataMetni(s) });
    if (s.kod === 'sas_uyusmuyor' || s.kod === 'esleme_yok') {
      setEsleme(null);
      setBasarisiz(true);
    }
  }

  return (
    <div id={HEDEF.telefonEsleme}>
      <h5>{TELEFON.esleBaslik}</h5>
      {esleme === null ? (
        <>
          {eslesik && <p className="t-meta">{TELEFON.yenidenEslemeUyarisi}</p>}
          <button type="button" disabled={!baslatilabilir || mesgul} onClick={() => void baslat()}>
            {basarisiz ? TELEFON.yenidenBaslat : TELEFON.esle}
          </button>
        </>
      ) : (
        <div>
          {esleme.sas === null && (
            <>
              <p>{TELEFON.qrYonerge}</p>
              <QrKod metin={esleme.qrMetni} />
            </>
          )}
          <div ref={sasRef} tabIndex={-1} aria-live="polite" aria-atomic="true">
            {esleme.sas === null ? <p className="ipucu">{TELEFON.sasBekleniyor}</p> : (
              <>
                <p>{TELEFON.sasBaslik}</p>
                <p><strong className="t-sayac-sayi" data-sas={esleme.sas}>{sasBicimi(esleme.sas)}</strong></p>
                <p>{TELEFON.sasYonerge}</p>
              </>
            )}
          </div>
          <p className="ipucu" role="timer">Kalan süre: {kalanSure(esleme.bitis, simdi)}</p>
          <div className="satir-dugmeler">
            {esleme.sas === null ? (
              <button type="button" className="ikincil" onClick={() => void vazgec()}>{TELEFON.vazgec}</button>
            ) : (
              <>
                <button type="button" disabled={mesgul} onClick={() => void onayla()}>{TELEFON.onayla}</button>
                <button type="button" className="ikincil" disabled={mesgul} onClick={() => void vazgec()}>{TELEFON.eslesmiyor}</button>
              </>
            )}
          </div>
        </div>
      )}
      <SonucSatiri sonuc={sonuc} />
    </div>
  );
}

/** Yıkıcı iptal: native modal ile onay; güvenli eylem (Vazgeç) önce ve odaklı. */
export function CihazIptal({ etkin, yenile, bitti }: { etkin: boolean; yenile(): void; bitti?: () => void }) {
  const { istemci } = useOfis();
  const pencere = useRef<HTMLDialogElement>(null);
  const vazgecRef = useRef<HTMLButtonElement>(null);
  const baslikId = useId();
  const aciklamaId = useId();
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  const [mesgul, setMesgul] = useState(false);

  function ac() {
    pencere.current?.showModal();
    vazgecRef.current?.focus();
  }

  async function onayla() {
    pencere.current?.close();
    if (mesgul) return;
    setMesgul(true);
    setSonuc(null);
    const s = await istemci.cagir('mobil.cihazIptal', {}, MobilTamamSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    setSonuc(s.ok ? { ok: true, metin: TELEFON.iptalEdildi } : { ok: false, metin: telefonHataMetni(s) });
    if (s.ok) bitti?.();
    // Hata durumunda da durum yenilenir (cihaz zaten iptal olmuş olabilir).
    yenile();
  }

  return (
    <div>
      {etkin && <button type="button" disabled={mesgul} onClick={ac}>{TELEFON.iptalEt}</button>}
      <dialog ref={pencere} aria-labelledby={baslikId} aria-describedby={aciklamaId}>
        <h1 id={baslikId}>{TELEFON.iptalBaslik}</h1>
        <p id={aciklamaId}>{TELEFON.iptalAciklama}</p>
        <div className="satir-dugmeler">
          <button type="button" ref={vazgecRef} className="ikincil" onClick={() => pencere.current?.close()}>
            {TELEFON.iptalVazgec}
          </button>
          <button type="button" onClick={() => void onayla()}>{TELEFON.iptalOnay}</button>
        </div>
      </dialog>
      <SonucSatiri sonuc={sonuc} />
    </div>
  );
}

function DurumSatirlari({ d }: { d: MobilDurumSonucu }) {
  const c = d.cihaz;
  return (
    <dl className="t-telefon-ozet">
      <dt>{TELEFON.role}</dt>
      <dd className="t-kesik">{d.roleUrl ?? TELEFON.roleYok}</dd>
      <dt>{TELEFON.kopru}</dt>
      <dd><DurumRozeti ton={KOPRU_TONU[d.kopru]} etiket={kopruEtiketi(d.kopru)} kucuk /></dd>
      <dt>{TELEFON.cihaz}</dt>
      <dd>{c === null ? TELEFON.cihazYok : `${c.kimlikKisa} · ${c.durum === 'etkin' ? 'Etkin' : 'İptal'}`}</dd>
      {c !== null && c.eslendi !== null && (<><dt>{TELEFON.eslendi}</dt><dd>{zamanMetni(c.eslendi)}</dd></>)}
      {c !== null && (<><dt>{TELEFON.push}</dt><dd>{c.pushVar ? TELEFON.pushVar : TELEFON.pushYok}</dd></>)}
      <dt>{TELEFON.bekleyen}</dt>
      <dd>{d.bekleyenGiden} zarf</dd>
      {d.sonBaglanti !== null && (<><dt>{TELEFON.sonBaglanti}</dt><dd>{zamanMetni(d.sonBaglanti)}</dd></>)}
    </dl>
  );
}

export function TelefonKarti({ okuma }: { okuma: MobilOkuma }) {
  const { durum: d, hata, yenile } = okuma;
  const kd = d === null ? null : telefonKartDurumu(d);
  const ipucu = kd === null ? null : kartIpucu(kd);
  return (
    <section className="t-kart" aria-label="Telefon" data-ton={kd === null ? 'bilinmiyor' : KART_TONU[kd]}>
      <div className="t-kart-ust">
        <h4 className="t-kart-baslik">{TELEFON.baslik}</h4>
        <DurumRozeti ton={kd === null ? 'bilinmiyor' : KART_TONU[kd]} etiket={kd === null ? 'Bilinmiyor' : KART_ETIKETI[kd]} />
      </div>
      {d === null ? (
        <p className="ipucu">{hata === null ? TELEFON.yukleniyor : TELEFON.okunamadi}</p>
      ) : (
        <>
          {ipucu !== null && <p className="uyari-kutusu">{ipucu}</p>}
          {hata !== null && <p className="ipucu">{hata}</p>}
          <DurumSatirlari d={d} />
          <MacAnahtari anahtar={d.macAnahtari} yenile={yenile} />
          {kd !== 'kapali' && d.macAnahtari !== null && (
            <Esleme baslatilabilir={kd !== null && eslemeBaslatilabilirMi(kd)} eslesik={kd === 'eslesik'} yenile={yenile} />
          )}
          {d.cihaz !== null && <CihazIptal etkin={d.cihaz.durum === 'etkin'} yenile={yenile} />}
        </>
      )}
    </section>
  );
}

/** Kayıt modunda yalnız cihaz iptali: `mobil.durum` + `mobil.cihazIptal`; cihaz yoksa görünmez. */
export function TelefonKayitModu() {
  const { durum, yenile } = useMobilDurum(null);
  const [iptalEdildi, setIptalEdildi] = useState(false);
  const etkin = durum?.cihaz?.durum === 'etkin';
  if (!etkin && !iptalEdildi) return null;
  return (
    <section aria-label={TELEFON.kayitModuBaslik}>
      <h3>{TELEFON.kayitModuBaslik}</h3>
      {etkin && <p className="ipucu">{TELEFON.kayitModuIpucu}</p>}
      <CihazIptal etkin={etkin} yenile={yenile} bitti={() => setIptalEdildi(true)} />
    </section>
  );
}
