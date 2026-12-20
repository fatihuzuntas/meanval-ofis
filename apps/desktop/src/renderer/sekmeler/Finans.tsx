import { Tarife } from './finans/Tarife.js';
// Finans sekmesi (plan §20.5, v4 §26.6): müşteri finansı kurumuna sabit, sıfır token, eski veri açıkça etiketli.
// Kayıt modunda kurum seçici gizli: sekme seçimden bağımsız anonim görünümü gösterir, kurum adı DOM'a girmez.
import { useEffect, useRef, useState } from 'react';
import {
  FinansGorunumuSemasi, MUSTERI_FINANSI_KURUMU, MusteriEsitleSonucuSemasi, MusteriFinansDokumuSonucuSemasi, type FinansGorunumu,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { zamanMetni } from '../ortak/bicim.js';
import { aramaAktifMi, aramaSuz } from '../ortak/arama.js';
import { bugunGunu } from '../ortak/kurGosterim.js';
import { kurumAdi, TUMU } from '../ortak/kurumlar.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../tasarim/Durum.js';
import { Ikon } from '../tasarim/Ikon.js';
import { GoreliZaman, useSimdi } from '../tasarim/zaman.js';
import { FinansOzeti } from './finans/FinansOzeti.js';
import { HizmetKartlari, TaksitKartlari } from './finans/TaksitKartlari.js';
import { FaturaKuyrugu } from './finans/FaturaKuyrugu.js';
import { Kurlar } from './finans/Kurlar.js';
import { dokumSuz } from './finans/dokumMantik.js';
import { hataOzeti } from './finans/hataOzeti.js';
import { TumKayitlar } from './finans/TumKayitlar.js';
import './finans/para.css';

// `g` null: 30 günlük görünüm alınamadı ya da yükleniyor; yerel döküm yine de çizilir.
function FinansIcerigi({ g, yenile, mesgul, aktif }: { g: FinansGorunumu | null; yenile: () => void; mesgul: boolean; aktif: boolean }) {
  const simdi = useSimdi();
  const { istemci, olaylar, kayitModu } = useOfis();
  // Tüm kayıtlar: yerel yansımadan, 30 gün sınırı yok; kayıt modunda hiç çağrılmaz ve çizilmez. Anahtardaki İstanbul
  // günü gece yarısı kalan/geçen günü tazeler.
  const { veri: dokum, hata: dokumHata, yukleniyor: dokumYukleniyor, yenile: dokumYenile } = useVeri(
    () => istemci.cagir('musteri.finansDokumu', {}, MusteriFinansDokumuSonucuSemasi), `finans-dokum-${bugunGunu(new Date(simdi))}`,
    aktif && !kayitModu,
  );
  useEffect(() => olaylar.dinle((o) => { if (o.type === 'musteri.guncellendi' || o.type === 'finance.updated') dokumYenile(); }));
  const [kapali, setKapali] = useState<ReadonlySet<number>>(new Set());
  const [arama, setArama] = useState('');
  const aramaAcik = aramaAktifMi(arama);
  const taksitler = g === null ? [] : aramaSuz(g.taksitler, arama, (t) => [t.musteriAd, t.etiket, t.paraBirimi]);
  const hizmetler = g === null ? [] : aramaSuz(g.hizmetler, arama, (h) => [
    h.musteriAd, h.etiket, h.hizmetTuru, h.saglayici, h.alanAdi, h.domainSahibi, h.vadeDurumEtiketi,
  ]);
  const dokumVar = !kayitModu && dokum !== null && !dokum.gizli;
  const dokumAramali = dokumVar && !(dokum.durum === 'erisim_yok' && dokum.nesil === 0);
  const dokumSuzulmus = dokumVar ? dokumSuz(dokum, arama) : null;
  const dokumToplam = dokumSuzulmus === null ? 0 : dokumSuzulmus.alacaklar.length + dokumSuzulmus.yenilemeler.length + dokumSuzulmus.tahsilatlar.length;
  // Kırpılmış dökümde arama yalnız gelen satırlarda; "Eşleşen yok" kırpma notunu gizlemesin.
  const dokumKirpik = dokumVar && (dokum.alacakToplamAdedi > dokum.alacaklar.length
    || dokum.yenilemeToplamAdedi > dokum.yenilemeler.length || dokum.tahsilatToplamAdedi > dokum.tahsilatlar.length);
  const toplam = taksitler.length + hizmetler.length + dokumToplam;
  const veriYok = g === null || g.sonBasariliYenilemeMs === null;
  const aramaGorunur = !veriYok || dokumAramali;
  const bos = aramaGorunur && aramaAcik && toplam === 0;
  // Son başarılı yenilemeden eski hatalar çözülmüştür, listelenmez; kalanlar aynı mesajda tek satıra toplanır.
  const { gruplar: hataGruplari, cozulmus: cozulmusAdet } = hataOzeti(g?.hatalar ?? [], g?.sonBasariliYenilemeMs ?? null);
  const enYeni = hataGruplari[0] ?? null;
  const sonHata = enYeni !== null && !kapali.has(enYeni.zamanMs) ? enYeni : null;
  const eskiHatalar = hataGruplari.filter((h) => h !== enYeni);
  return (
    <>
      {g !== null && <FinansOzeti g={g} simdi={simdi} />}
      {aramaGorunur && <div className="para-arama"><AramaKutusu deger={arama} degisti={setArama} ad="Finansta ara" sonuc={aramaAcik ? toplam : undefined} /></div>}
      {aramaGorunur && aramaAcik && <p className="t-meta" role="note">Kartlar ve tablolar aramaya göre süzülür; sayaçlar ve toplam kartları tüm kayıtlar içindir.</p>}
      {bos && <BosDurum metin="Eşleşen yok" />}
      {g !== null && !bos && !veriYok && (
        <section aria-label="Taksitler" className="para-bolum">
          <h3>Taksitler{aramaAcik && <span className="t-meta"> · {taksitler.length} eşleşen / {g.taksitler.length}</span>}</h3>
          {aramaAcik && taksitler.length === 0 ? <BosDurum metin="Eşleşen yok" /> : <TaksitKartlari taksitler={taksitler} />}
        </section>
      )}
      {g !== null && !bos && !veriYok && (
        <section aria-label="Hizmet yenilemeleri" className="para-bolum">
          <h3>Domain, hosting ve bakım{aramaAcik && <span className="t-meta"> · {hizmetler.length} eşleşen / {g.hizmetler.length}</span>}</h3>
          {aramaAcik && hizmetler.length === 0 ? <BosDurum metin="Eşleşen yok" /> : <HizmetKartlari hizmetler={hizmetler} />}
        </section>
      )}
      {g !== null && g.uyarilar.length > 0 && (
        <section aria-label="Uyarılar" className="para-bolum">
          <h3>Uyarılar</h3>
          <ul className="t-adimlar">{g.uyarilar.map((u, i) => (
            <li key={`${u.kaynakId}-${i}`} className="t-serit" data-ton="uyari"><Ikon ad="ucgen" />{u.mesaj}</li>
          ))}</ul>
        </section>
      )}
      {hataGruplari.length > 0 && (
        <section aria-label="Yenileme hataları" className="para-bolum">
          <h3>Son hatalar</h3>
          {sonHata !== null && (
            <HataSeridi
              metin={<>{zamanMetni(sonHata.zamanMs)} · {sonHata.mesaj}{sonHata.adet > 1 && ` (${sonHata.adet} kez)`}</>}
              yenidenDene={yenile}
              mesgul={mesgul}
              kapat={() => setKapali((o) => new Set(o).add(sonHata.zamanMs))}
            />
          )}
          <ul className="t-adimlar para-hatalar">{eskiHatalar.map((h) => (
            <li key={`${h.zamanMs}-${h.kod}`} className="t-serit" data-ton="hata" title={h.kod}>
              <Ikon ad="ucgen" /><span><GoreliZaman ms={h.zamanMs} simdi={simdi} /> · {h.mesaj}{h.adet > 1 && ` (${h.adet} kez)`}</span>
            </li>
          ))}</ul>
        </section>
      )}
      {cozulmusAdet > 0 && hataGruplari.length === 0 && (
        <p className="t-meta">Önceki {cozulmusAdet} yenileme hatası son başarılı yenilemeyle çözüldü.</p>
      )}
      {g !== null && <Kurlar aktif={aktif} />}
      {!kayitModu && dokum === null && (
        <section aria-label="Tüm kayıtlar" className="para-bolum">
          <h3>Tüm kayıtlar</h3>
          {dokumHata !== null
            ? <HataSeridi metin={`Tüm kayıtlar okunamadı: ${dokumHata}`} yenidenDene={dokumYenile} mesgul={dokumYukleniyor} />
            : <Yukleniyor metin="Tüm kayıtlar yükleniyor…" satir={3} />}
        </section>
      )}
      {dokumVar && dokumHata !== null && (
        <HataSeridi metin={`Tüm kayıtlar yenilenemedi, önceki veri gösteriliyor: ${dokumHata}`} yenidenDene={dokumYenile} mesgul={dokumYukleniyor} />
      )}
      {(!bos || dokumKirpik) && dokum !== null && dokumSuzulmus !== null && <TumKayitlar dokum={dokum} suzulmus={dokumSuzulmus} aramaAcik={aramaAcik} />}
    </>
  );
}

export function Finans({ aktif, onayAc = () => undefined, tarifeOdagi = 0 }: { aktif: boolean; onayAc?: (oneriId: number) => void; tarifeOdagi?: number }) {
  const [bolum, setBolum] = useState<'ozet' | 'fatura' | 'tarife'>('ozet');
  const { istemci, olaylar, kurum, kurumlar, secKurum, kayitModu } = useOfis();
  useEffect(() => { if (tarifeOdagi > 0) setBolum('tarife'); }, [tarifeOdagi]);
  const finansKurumuMu = kayitModu || kurum === TUMU || kurum === MUSTERI_FINANSI_KURUMU;
  const finansKurumuAdi = kurumAdi(kurumlar, MUSTERI_FINANSI_KURUMU);
  const elleRef = useRef(false);
  const { veri, hata, yukleniyor, yenile } = useVeri(() => {
    const elle = elleRef.current;
    elleRef.current = false;
    return istemci.cagir('finans.yenile', { elle }, FinansGorunumuSemasi);
  }, 'finans', aktif && finansKurumuMu && bolum === 'ozet');

  useEffect(() => olaylar.dinle((o) => { if (o.type === 'finance.updated') yenile(); }));
  // Elle yenileme müşteri yansımasını da eşitler (kullanıcı eylemi); döküm `musteri.guncellendi` ile tazelenir.
  const elleYenile = () => {
    // Eşitleme hatası Müşteriler'de ve yansıma durumunda görünür; burada yutulur.
    if (!kayitModu) istemci.cagir('musteri.esitle', {}, MusteriEsitleSonucuSemasi).catch(() => undefined);
    elleRef.current = true;
    yenile();
  };

  if (!finansKurumuMu) {
    return (
      <div className="t-kart" role="note">
        <h3>Finans</h3>
        <p>Müşteri finansı yalnız {finansKurumuAdi}'de tutulur.</p>
        <button type="button" onClick={() => secKurum(MUSTERI_FINANSI_KURUMU)}>{finansKurumuAdi}'e geç</button>
      </div>
    );
  }
  return (
    <div className="sekme-icerigi">
      <nav aria-label="Finans görünümü"><button type="button" aria-current={bolum === 'ozet' ? 'page' : undefined} onClick={() => setBolum('ozet')}>Özet</button> <button type="button" aria-current={bolum === 'fatura' ? 'page' : undefined} onClick={() => setBolum('fatura')}>Fatura kuyruğu</button> <button type="button" aria-current={bolum === 'tarife' ? 'page' : undefined} onClick={() => setBolum('tarife')}>Tarife</button></nav>
      {bolum === 'tarife' ? <Tarife aktif={aktif} /> : bolum === 'fatura' ? <FaturaKuyrugu aktif={aktif} onayAc={onayAc} /> : <>
      <div className="sekme-basligi">
        <h2>Finans {!kayitModu && <span className="t-cip">{finansKurumuAdi}</span>}</h2>
        <button type="button" disabled={yukleniyor} onClick={elleYenile}>
          {yukleniyor ? 'Yenileniyor…' : 'Yenile'}
        </button>
      </div>
      {hata !== null && <HataSeridi metin={hata} yenidenDene={elleYenile} mesgul={yukleniyor} />}
      {veri === null && hata === null && <Yukleniyor metin="Yükleniyor…" satir={3} />}
      {(veri !== null || !kayitModu) && <FinansIcerigi g={veri} yenile={elleYenile} mesgul={yukleniyor} aktif={aktif} />}
      </>}
    </div>
  );
}
