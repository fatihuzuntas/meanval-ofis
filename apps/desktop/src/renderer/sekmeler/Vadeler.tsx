// Vadeler sekmesi (v4 §27.2, §26.6, §28.1): tek vade takvimi; tahsil / yenile / öde yönleri ayrı.
// Host'un ilişkili grupları tek kartta (tbody) toplanır; önerilen ve onaylı bağ rozetle ayrılır.
// İş ve kişisel kurum abonelikleri kayıt modu kapalıyken eklenebilir, ödendi işaretlenebilir ve Showcase ile bağlanabilir.
import { useEffect, useState } from 'react';
import {
  AbonelikYazimSonucuSemasi, BakimDurumSonucuSemasi, FinansGorunumuSemasi, VadeListeSonucuSemasi, type VadeDilimi, type VadeKalemi,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { aramaAktifMi, aramaSuz } from '../ortak/arama.js';
import { abonelikKapaliOgren } from '../ortak/abonelikBolumu.js';
import { AbonelikBaglamaKarti, AbonelikEkleFormu } from '../ortak/AbonelikYonetimi.js';
import { tarihMetni } from '../ortak/bicim.js';
import { kurumAdi, TUMU } from '../ortak/kurumlar.js';
import { KalemSatirlari, VadeGrubuKarti, type KalemEylemleri } from '../ortak/VadeKalemSatiri.js';
import { DILIM_SIRASI, DilimSuzgeci, ParaToplami, VERI_DURUMU_ETIKETLERI } from '../ortak/vadeGosterim.js';
import { vadeParcalari } from '../ortak/vadeGruplari.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../tasarim/Durum.js';
import { Ikon } from '../tasarim/Ikon.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import { adimHaritasi } from './musteriler/bakimGosterim.js';
import { VERI_DURUMU_TONU } from './finans/dilimTonu.js';
import './finans/para.css';

export function Vadeler({ aktif }: { aktif: boolean }) {
  const { istemci, olaylar, kurum, kurumlar, kayitModu, kurumBildir } = useOfis();
  const [dilim, setDilim] = useState<VadeDilimi | 'hepsi'>('hepsi');
  const [baglanan, setBaglanan] = useState<VadeKalemi | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const [eylemHata, setEylemHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [arama, setArama] = useState('');
  const { veri: yuklenen, hata, yukleniyor, yenile } = useVeri(
    async () => {
      const sonuc = await istemci.cagir('vade.liste', kurum === TUMU ? {} : { kurum }, VadeListeSonucuSemasi);
      return sonuc?.ok === true ? { ...sonuc, veri: { kurum, vadeler: sonuc.veri } } : sonuc;
    },
    `vade-${kurum}`,
    aktif,
  );
  const veri = yuklenen?.kurum === kurum ? yuklenen.vadeler : null;
  // Bakım takvim adımı ikincil veri: alınamazsa satır rozetsiz kalır.
  const bakim = useVeri(() => istemci.cagir('bakim.durum', {}, BakimDurumSonucuSemasi), 'bakim-durum-vade', aktif && !kayitModu);
  const bakimYenile = bakim.yenile;
  const adimlar = adimHaritasi(bakim.veri?.gizli === true ? undefined : bakim.veri?.hizmetler);

  // Müşteri yansıması ödeme yönünü (Tahsil et rozeti) değiştirebilir.
  useEffect(() => olaylar.dinle((o) => { if (o.type === 'finance.updated' || o.type === 'musteri.guncellendi') { yenile(); bakimYenile(); } }));
  useEffect(() => { for (const k of veri?.kalemler ?? []) kurumBildir(k.kurum); }, [veri, kurumBildir]);

  async function odendi(k: VadeKalemi) {
    if (k.vade === null || mesgul || kayitModu) return;
    setMesgul(true);
    setEylemHata(null);
    setBilgi(null);
    const s = await istemci.cagir('abonelik.odendi', { id: k.kaynakId, vade: k.vade }, AbonelikYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      if (s.kod === 'abonelik_kapali') abonelikKapaliOgren(istemci);
      setEylemHata(hataMetni(s));
      return;
    }
    setBilgi('Dönem ödendi olarak işaretlendi.');
    yenile();
  }

  // Arama dilim süzgeciyle birlikte çalışır; sayaçlar arama sonucuna göre.
  const aramali = aramaSuz(veri?.kalemler ?? [], arama, (k) => [k.etiket, k.tur, k.grup, k.alanAdi, kurumAdi(kurumlar, k.kurum)]);
  const aramaAcik = aramaAktifMi(arama);
  const dilimSayilari = Object.fromEntries(DILIM_SIRASI.map((d) => [d, aramali.filter((k) => k.dilim === d).length])) as Record<VadeDilimi, number>;
  const kalemler = aramali.filter((k) => dilim === 'hepsi' || k.dilim === dilim);
  const eylemler: KalemEylemleri = {
    gizle: kayitModu,
    mesgul,
    baglananId: baglanan?.kaynakId ?? null,
    kurumAd: (k) => kurumAdi(kurumlar, k),
    kurumRenk: (k) => (kayitModu ? null : kurumlar.find((x) => x.id === k)?.renk ?? null),
    bakimAdimi: (k) => (k.kaynak === 'customer_service' ? adimlar.get(k.kaynakId) ?? null : null),
    onOdendi: (satir) => void odendi(satir),
    onBagla: (satir) => setBaglanan((o) => (o?.kaynakId === satir.kaynakId ? null : satir)),
  };
  // Vade listesi yalnız yerel görünümü okur; kaynağı yenilemek ayrı bir finans çağrısıdır.
  async function kaynagiYenile() {
    if (mesgul || kayitModu) return;
    setMesgul(true);
    setEylemHata(null);
    const s = await istemci.cagir('finans.yenile', { elle: true }, FinansGorunumuSemasi);
    setMesgul(false);
    if (s !== null && !s.ok) setEylemHata(hataMetni(s));
    else if (s?.ok === true) {
      // Yukarı akış hatası RPC hatası değil, görünümün hata listesinde gelir.
      if (s.veri.durum !== 'guncel') setEylemHata(s.veri.hatalar.at(-1)?.mesaj ?? 'Kaynak yenilenemedi; ayrıntı Finans sekmesinde.');
      else setBilgi('Kaynak yenilendi.');
    }
    yenile();
  }
  const varsayilanKurum = kurum === TUMU ? 'meanval' : kurum;
  const gosterilenHata = eylemHata ?? hata;

  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Vadeler {kurum !== TUMU && !kayitModu && <span className="t-cip">{kurumAdi(kurumlar, kurum)}</span>}</h2>
        <button type="button" className="ikincil" disabled={yukleniyor} onClick={yenile}>Listeyi yenile</button>
      </div>
      {gosterilenHata !== null && <HataSeridi metin={gosterilenHata} mesgul={yukleniyor} {...(eylemHata === null ? { yenidenDene: yenile } : { kapat: () => setEylemHata(null) })} />}
      {bilgi !== null && <p role="status" className="basari">{bilgi}</p>}
      {veri === null && hata === null && <Yukleniyor metin="Yükleniyor…" satir={3} />}
      {veri !== null && (
        <>
          <div className="sekme-basligi para-durum">
            {veri.eskiVeriEtiketi === null && <DurumRozeti ton={VERI_DURUMU_TONU[veri.durum]} etiket={VERI_DURUMU_ETIKETLERI[veri.durum]} />}
            <span className="t-meta">İş günü {tarihMetni(veri.isGunu)}</span>
          </div>
          {veri.eskiVeriEtiketi !== null && (
            <p className="t-serit" data-ton="uyari" role="status">
              <Ikon ad="ucgen" />{veri.eskiVeriEtiketi}
              {veri.durum !== 'guncel' && !kayitModu && (
                <button type="button" className="kucuk ikincil" disabled={mesgul || yukleniyor} onClick={() => void kaynagiYenile()}>Kaynağı yenile</button>
              )}
            </p>
          )}
          <div className="t-toplamlar">
            <ParaToplami ad="Tahsil edilecek" toplam={veri.toplamlar.tahsil} ton="iyi" />
            <ParaToplami ad="Yenilenecek" toplam={veri.toplamlar.yenile} ton="surec" />
            <ParaToplami ad="Ödenecek" toplam={veri.toplamlar.ode} ton="uyari" />
          </div>
          <AramaKutusu deger={arama} degisti={setArama} ad="Vadelerde ara" sonuc={aramaAcik ? kalemler.length : undefined} kisayol={aktif} />
          <DilimSuzgeci sayilar={dilimSayilari} secili={dilim} sec={setDilim} />
          {veri.ipuclari.length > 0 && (
            <ul className="t-adimlar" aria-label="İpuçları">{veri.ipuclari.map((i, n) => (
              <li key={`${i.kaynakId}-${n}`} className="t-serit" data-ton="surec"><Ikon ad="soru" />{i.mesaj}</li>
            ))}</ul>
          )}
          {kalemler.length === 0 ? <BosDurum metin={aramaAcik ? 'Eşleşen yok' : 'Bu süzgeçte vade yok.'} /> : (
            // Dar panelde sütunlar ezilmez; yalnız tablo kendi kabında kayar (canlı tur 7).
            <div className="tablo-kaydirma" role="region" aria-label="Vade takvimi tablosu" tabIndex={0}>
              <table aria-label="Vade takvimi" className="vade-tablosu para-tablo">
                <thead>
                  <tr>
                    <th scope="col">Yön</th>
                    <th scope="col">Kalem</th>
                    <th scope="col" className="sayi">Tutar</th>
                    <th scope="col">Vade</th>
                    <th scope="col">Dilim</th>
                    <th scope="col">Kurum</th>
                    {!kayitModu && <th scope="col">Eylem</th>}
                  </tr>
                </thead>
                {vadeParcalari(kalemler).map((p) => p.tur === 'tekil'
                  ? <KalemSatirlari key={`t-${p.kalemler[0]?.kaynak ?? ''}-${p.kalemler[0]?.kaynakId ?? ''}`}
                    kalemler={p.kalemler} e={eylemler} />
                  : <VadeGrubuKarti key={`g-${p.grup}`} kalemler={p.kalemler} e={eylemler} sutun={kayitModu ? 6 : 7}
                    sira={p.sira} />)}
              </table>
            </div>
          )}
          {!kayitModu && baglanan !== null && (
            <AbonelikBaglamaKarti
              fatura={baglanan}
              kapat={() => setBaglanan(null)}
              baglandi={(m) => { setBaglanan(null); setBilgi(m); yenile(); }}
            />
          )}
          {!kayitModu && (
            <details className="t-acilir vade-ekle">
              <summary>Fatura / abonelik ekle</summary>
              <AbonelikEkleFormu
                key={varsayilanKurum}
                kurumlar={kurumlar}
                varsayilanKurum={varsayilanKurum}
                kaydedildi={(m) => { setBilgi(m); yenile(); }}
              />
            </details>
          )}
        </>
      )}
    </div>
  );
}
