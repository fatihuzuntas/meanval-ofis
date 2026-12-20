// Müşteriler > Eksikler: yansımadan canlı türetilen eksik alanlar, müşteri başına tek "kayıt düzeltme" onay kartı.
// Yazma yolu: girdi → `musteri.eksikKartAc` → Onay kutusu (önizle → onay → Showcase). Burada Showcase'e doğrudan yazım yok.
import { useState } from 'react';
import {
  hizmetTuruEtiketi, MusteriDurumuSemasi, MusteriEksikIslemAcSonucuSemasi, MusteriEksikKartAcSonucuSemasi,
  type EksikMusteri, type MusteriEksiklerSonucu, type MusteriEksikIslemAcParams, type MusteriEksikKartAcParams,
} from '@ofis/contracts';
import { useOfis } from '../../../durum/baglam.js';
import { hataMetni, type Sonuc } from '../../../durum/istemci.js';
import { AramaKutusu } from '../../../ortak/AramaKutusu.js';
import { aramaAktifMi } from '../../../ortak/arama.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../../../tasarim/Durum.js';
import { DurumRozeti } from '../../../tasarim/Rozet.js';
import { EksikHizmetSatiri } from './EksikHizmetSatiri.js';
import { OdemeListesi, TeklifListesi } from './EksikIslemleri.js';
import { YeniHizmetListesi, YeniMusteriFormu } from './YeniKayitFormu.js';
import {
  BOS_MUSTERI_TASLAGI, bosHizmetTaslagi, duzenlenebilirSatirMi, hizmetAdi, ILISKI_SECENEKLERI, kartParametreleri, MUSTERI_DURUMU_SECENEKLERI, musteriSuz, pasifUyarisi, yazilabilirBlokMu,
  type MusteriTaslagi,
} from './eksikMantik.js';
import './eksikler.css';

interface BlokProps {
  m: EksikMusteri; t: MusteriTaslagi; degistir: (y: Partial<MusteriTaslagi>) => void; mesgul: boolean; hata: string | null; bilgi: boolean;
  kartAc: (m: EksikMusteri, p: MusteriEksikKartAcParams) => Promise<boolean>; islemAc: (m: EksikMusteri, p: MusteriEksikIslemAcParams) => Promise<boolean>;
  onayAc: (oneriId: number) => void;
}

function MusteriBlogu({ m, t, degistir, mesgul, hata, bilgi, kartAc, islemAc, onayAc }: BlokProps) {
  const sonuc = kartParametreleri(m, t);
  const satirlar = m.hizmetler.filter((h) => h.eksikler.length > 0);
  const uyari = pasifUyarisi(m, t);
  const islem = (p: MusteriEksikIslemAcParams) => islemAc(m, p);
  const iliskiDegeri = t.iliski !== '' ? t.iliski : m.iliski ?? '';
  const durumDegeri = t.durum !== '' ? t.durum : m.durum ?? '';
  const baslikId = `eksik-m-${m.musteriId}`;
  const kartId = m.acikKartId;
  return (
    <section className="eksik-musteri" aria-labelledby={baslikId}>
      <header className="eksik-baslik">
        <h3 id={baslikId}>{m.ad || 'İsimsiz müşteri'}</h3>
        {kartId !== null && (
          <>
            <DurumRozeti ton="surec" etiket="Onay kartı açık" kucuk />
            <button type="button" className="ikincil kucuk" onClick={() => onayAc(kartId)}>Onay kutusunda aç</button>
          </>
        )}
        <label className="eksik-iliski">İlişki
          <select value={iliskiDegeri} disabled={!m.yazilabilir} aria-describedby={m.iliski === null ? `${baslikId}-iliski` : undefined}
            onChange={(e) => { const x = ILISKI_SECENEKLERI.find((o) => o.deger === e.target.value); degistir({ iliski: x === undefined || x.deger === m.iliski ? '' : x.deger }); }}>
            {m.iliski === null && <option value="">Belirlenmedi</option>}
            {ILISKI_SECENEKLERI.map((o) => <option key={o.deger} value={o.deger}>{o.etiket}</option>)}
          </select></label>
        {m.iliski === null && <span id={`${baslikId}-iliski`}><DurumRozeti ton="uyari" etiket="İlişki eksik" kucuk /></span>}
        <label className="eksik-iliski eksik-durum">Durum
          <select value={durumDegeri} disabled={!m.yazilabilir} aria-describedby={uyari === null ? undefined : `${baslikId}-durum`}
            onChange={(e) => { const x = MusteriDurumuSemasi.safeParse(e.target.value); degistir({ durum: x.success && x.data !== m.durum ? x.data : '' }); }}>
            {m.durum === null && <option value="">Belirlenmedi</option>}
            {MUSTERI_DURUMU_SECENEKLERI.map((o) => <option key={o.deger} value={o.deger}>{o.etiket}</option>)}
          </select></label>
      </header>
      {uyari !== null && <p id={`${baslikId}-durum`} className="t-serit" data-ton="uyari" role="status">{uyari}</p>}
      {!m.yazilabilir && <p className="t-meta">Bu müşteri Ofis'ten yazılamıyor (revizyon yok ya da arşivli); Showcase panelinden düzelt.</p>}
      {satirlar.map((h) => (
        <div key={h.hizmetId} className="eksik-hizmet-blok">
          {duzenlenebilirSatirMi(h) ? (
            <EksikHizmetSatiri h={h} t={t.hizmetler[h.hizmetId] ?? bosHizmetTaslagi(h)}
              degistir={(y) => degistir({ hizmetler: { ...t.hizmetler, [h.hizmetId]: { ...(t.hizmetler[h.hizmetId] ?? bosHizmetTaslagi(h)), ...y } } })} />
          ) : <p className="t-meta">{hizmetTuruEtiketi(h.tur)} · {hizmetAdi(h)}</p>}
          <OdemeListesi h={h} mesgul={mesgul} islemAc={islem} />
        </div>
      ))}
      <TeklifListesi teklifler={m.teklifler} mesgul={mesgul} islemAc={islem} />
      {m.yazilabilir && <YeniHizmetListesi liste={t.yeniler} degisti={(yeniler) => degistir({ yeniler })} />}
      <div className="eksik-eylemler" aria-live="polite">
        {!sonuc.ok && !sonuc.bos && <p className="eksik-sorunlar">{sonuc.hata}</p>}
        {hata !== null && <p className="eksik-sorunlar" role="alert">{hata}</p>}
        {bilgi && <p className="t-meta" role="status">Onay kartı açıldı.</p>}
      </div>
      <button type="button" disabled={mesgul || !m.yazilabilir || !sonuc.ok} onClick={() => { if (sonuc.ok) void kartAc(m, sonuc.params); }}>
        Bu müşteri için onay kartı aç
      </button>
    </section>
  );
}

export interface EksiklerProps {
  veri: MusteriEksiklerSonucu | null; hata: string | null; yukleniyor: boolean; yenile: () => void; gizli: boolean; aktif: boolean;
  onayAc: (oneriId: number) => void;
}

export function Eksikler({ veri, hata, yukleniyor, yenile, gizli, aktif, onayAc }: EksiklerProps) {
  const { istemci } = useOfis();
  const [arama, setArama] = useState('');
  const [taslaklar, setTaslaklar] = useState<Readonly<Record<string, MusteriTaslagi>>>({});
  const [mesgul, setMesgul] = useState(false);
  const [hatalar, setHatalar] = useState<Readonly<Record<string, string>>>({});
  const [acilan, setAcilan] = useState<string | null>(null);
  const [yeniHata, setYeniHata] = useState<string | null>(null);

  if (gizli || veri?.gizli === true) return <p role="status">Kayıt modunda gizli</p>;
  if (veri === null) return hata === null ? <Yukleniyor metin="Yükleniyor…" /> : <HataSeridi metin={hata} mesgul={yukleniyor} yenidenDene={yenile} />;

  const aramaAcik = aramaAktifMi(arama);
  const bloklar = musteriSuz(veri.musteriler.filter(yazilabilirBlokMu), arama);
  const bos = veri.musteriler.length === 0;

  // Kart açılırken aynı müşterinin bekleyen kartı host'ta geçersiz olur; yeniden yükleme rozeti tazeler.
  async function calistir(m: EksikMusteri | null, cagri: () => Promise<Sonuc<unknown> | null>, taslakSifirla: boolean): Promise<boolean> {
    const anahtar = m?.musteriId ?? '';
    setMesgul(true);
    setAcilan(null);
    setYeniHata(null);
    setHatalar((o) => ({ ...o, [anahtar]: '' }));
    const s = await cagri();
    setMesgul(false);
    if (s === null) return false;
    if (!s.ok) {
      if (m === null) setYeniHata(hataMetni(s)); else setHatalar((o) => ({ ...o, [anahtar]: hataMetni(s) }));
      return false;
    }
    if (m !== null) {
      if (taslakSifirla) setTaslaklar((o) => ({ ...o, [anahtar]: BOS_MUSTERI_TASLAGI }));
      setAcilan(anahtar);
    }
    yenile();
    return true;
  }
  const kartAc = (m: EksikMusteri | null, p: MusteriEksikKartAcParams) => calistir(m, () => istemci.cagir('musteri.eksikKartAc', p, MusteriEksikKartAcSonucuSemasi), true);
  const islemAc = (m: EksikMusteri, p: MusteriEksikIslemAcParams) => calistir(m, () => istemci.cagir('musteri.eksikIslemAc', p, MusteriEksikIslemAcSonucuSemasi), false);

  return (
    <div className="eksikler">
      {hata !== null && <HataSeridi metin={hata} mesgul={yukleniyor} yenidenDene={yenile} />}
      {veri.durum !== 'guncel' && (
        <p className="t-serit" data-ton="uyari" role="status">
          {veri.durum === 'eski' ? 'Eski veri gösteriliyor; son eşitleme güncel değil.' : 'Showcase defter erişimi yok; eksikler son eşitlemeden.'}
        </p>
      )}
      {veri.kirpildi === true && <p className="t-meta">Liste üst sınıra ulaştı; sondaki müşteriler gösterilmiyor.</p>}
      <p className="t-meta" role="status">
        {veri.sayilar.musteri} müşteride {veri.sayilar.yazilabilir} düzeltilebilir eksik · {veri.sayilar.saltOkunur} Ofis'ten giderilemeyen
      </p>
      {bos ? <BosDurum metin="Eksik bilgi yok" /> : (
        <>
          <AramaKutusu deger={arama} degisti={setArama} ad="Eksiklerde ara" sonuc={aramaAcik ? bloklar.length : undefined} kisayol={aktif} />
          {bloklar.length === 0 && <BosDurum metin={aramaAcik ? 'Eşleşen yok' : 'Ofis\'ten düzeltilebilir eksik yok.'} />}
          {bloklar.map((m) => (
            <MusteriBlogu key={m.musteriId} m={m} t={taslaklar[m.musteriId] ?? BOS_MUSTERI_TASLAGI} mesgul={mesgul} hata={hatalar[m.musteriId] || null}
              bilgi={acilan === m.musteriId} kartAc={kartAc} islemAc={islemAc} onayAc={onayAc}
              degistir={(y) => setTaslaklar((o) => ({ ...o, [m.musteriId]: { ...(o[m.musteriId] ?? BOS_MUSTERI_TASLAGI), ...y } }))} />
          ))}
        </>
      )}
      <YeniMusteriFormu mesgul={mesgul} hata={yeniHata} gonder={(p) => kartAc(null, p)} />
    </div>
  );
}
