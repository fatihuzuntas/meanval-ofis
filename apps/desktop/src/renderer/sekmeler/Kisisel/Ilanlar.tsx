import { useRef, useState } from 'react';
import {
  IlanDurumSonucuSemasi, IlanIsaretiSemasi, IlanIsaretleSonucuSemasi, IlanListeSonucuSemasi, IlanSurenSemasi,
  type IlanDurumSonucu, type IlanIsareti, type IlanSatiri,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni, type Sonuc } from '../../durum/istemci.js';
import { useOlayTetigi } from '../composer/kadroTazele.js';
import type { TerminalSekmesi } from '../terminal/TerminalPaneli.js';
import {
  ILAN_DURUM_ETIKETLERI, ILAN_ISARET_ETIKETLERI, ILAN_KAYNAK_ETIKETLERI, ILAN_YENILEYEN_OLAYLAR,
  ilanAdresi, ilanHazirlikEksikleri, ilanTarihMetni, ilanTerminalSekmesi,
} from './ilanGosterim.js';
import { KASA_KILITLI, KASA_KILITLI_METNI } from './takvimGosterim.js';

interface IlanlarOzellikleri {
  aktif: boolean;
  onTerminal?: ((sekme: TerminalSekmesi) => void) | undefined;
}

export function Ilanlar({ aktif, onTerminal }: IlanlarOzellikleri) {
  const { kayitModu, modDogrulandi } = useOfis();
  if (!aktif || kayitModu || modDogrulandi === false) return null;
  return <IlanlarIcerigi onTerminal={onTerminal} />;
}

function IlanOzeti({ durum }: { durum: IlanDurumSonucu }) {
  const eksikler = ilanHazirlikEksikleri(durum.hazir);
  return (
    <div className="kart">
      <p role="status">
        {durum.suren !== null ? 'İş taraması sürüyor.' : durum.vadesiGeldi ? 'İş taraması zamanı geldi.' : 'İş taraması beklemede.'}
      </p>
      <p>Son tarama {ilanTarihMetni(durum.sonTarama, 'yok')} · Sonraki tarama {ilanTarihMetni(durum.sonraki, 'belirlenmedi')}</p>
      <p>Yeni {durum.sayilar.yeni} · Uygun {durum.sayilar.uygun} · Başvuruldu (beyan) {durum.sayilar.basvuruldu}</p>
      {eksikler.length > 0 && <ul aria-label="Hazırlık eksikleri">{eksikler.map((eksik) => <li key={eksik}>{eksik}</li>)}</ul>}
    </div>
  );
}

function IlanBaglantisi({ url }: { url: string }) {
  const [bilgi, setBilgi] = useState<string | null>(null);
  const adres = ilanAdresi(url);
  if (adres === null) return <>Adres kullanılamıyor</>;
  const pano = navigator.clipboard;
  return (
    <>
      <span className="ilan-adresi">{adres}</span>
      {pano !== undefined && (
        <button type="button" className="ikincil kucuk" onClick={() => {
          void pano.writeText(adres).then(
            () => setBilgi('Bağlantı kopyalandı.'),
            () => setBilgi('Bağlantı kopyalanamadı.'),
          );
        }}>Bağlantıyı kopyala</button>
      )}
      {bilgi !== null && <div className="ipucu" role="status">{bilgi}</div>}
    </>
  );
}

function IlanTablosu({ ilanlar, mesgul, isaretle }: {
  ilanlar: readonly IlanSatiri[];
  mesgul: boolean;
  isaretle(anahtar: string, durum: IlanIsareti): void;
}) {
  return (
    <div className="ilan-tablo-kaydir" role="region" aria-label="İlan listesi" tabIndex={0}>
      <table aria-label="İş ilanları">
        <thead>
          <tr>{['İlan', 'Puan', 'Kaynak', 'Durum', 'Tarihler', 'Bağlantı', 'İşaretle'].map((baslik) => <th key={baslik} scope="col">{baslik}</th>)}</tr>
        </thead>
        <tbody>
          {ilanlar.map((ilan) => (
            <tr key={ilan.anahtar}>
              <th scope="row">
                {ilan.baslik.deger}
                {ilan.sirket !== null && <div className="ipucu">{ilan.sirket.deger}</div>}
                {ilan.konum !== null && <div className="ipucu">{ilan.konum.deger}</div>}
              </th>
              <td>{ilan.puan}</td>
              <td>{ILAN_KAYNAK_ETIKETLERI[ilan.kaynak]}</td>
              <td>{ILAN_DURUM_ETIKETLERI[ilan.durum]}</td>
              <td>
                <div>İlk görülme {ilanTarihMetni(ilan.ilkGorulme)}</div>
                <div>Son görülme {ilanTarihMetni(ilan.sonGorulme)}</div>
                {ilan.basvuruAt !== null && <div>Başvuru (beyan) {ilanTarihMetni(ilan.basvuruAt)}</div>}
              </td>
              <td><IlanBaglantisi key={ilan.url.deger} url={ilan.url.deger} /></td>
              <td>
                <div className="satir-dugmeler">
                  {IlanIsaretiSemasi.options.map((isaret) => (
                    <button key={isaret} type="button" className="ikincil kucuk" disabled={mesgul || ilan.durum === isaret}
                      onClick={() => isaretle(ilan.anahtar, isaret)}>{ILAN_ISARET_ETIKETLERI[isaret]}</button>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IlanlarIcerigi({ onTerminal }: Pick<IlanlarOzellikleri, 'onTerminal'>) {
  const { istemci, olaylar } = useOfis();
  const tetik = useOlayTetigi(olaylar, ILAN_YENILEYEN_OLAYLAR);
  const durum = useVeri(() => istemci.cagir('ilan.durum', {}, IlanDurumSonucuSemasi), `ilan-durum-${tetik}`);
  const etkin = durum.hata === null && durum.veri?.etkin === true;
  const liste = useVeri(() => istemci.cagir('ilan.liste', {}, IlanListeSonucuSemasi), `ilan-liste-${tetik}`, etkin, String(etkin));
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const islemKilidi = useRef(false);

  function yenile() {
    durum.yenile();
    liste.yenile();
  }

  async function islemYap<T>(cagir: () => Promise<Sonuc<T> | null>, basarili?: (veri: T) => void) {
    if (islemKilidi.current) return;
    islemKilidi.current = true;
    setMesgul(true);
    setHata(null);
    try {
      const s = await cagir();
      if (s === null) return;
      if (s.ok) basarili?.(s.veri);
      else setHata(hataMetni(s));
      yenile();
    } finally {
      islemKilidi.current = false;
      setMesgul(false);
    }
  }

  const durumVerisi = etkin ? durum.veri : null;
  const listeVerisi = etkin && liste.hata === null ? liste.veri : null;
  const kapali = durum.hataKodu === 'ilan_kapali' || durum.veri?.etkin === false;
  const kilitli = durum.hataKodu === KASA_KILITLI || liste.hataKodu === KASA_KILITLI;
  const gorunenHata = hata ?? (kilitli || kapali ? null : durum.hata ?? liste.hata);
  const ilkYukleme = (durum.yukleniyor && durum.veri === null) || (etkin && liste.yukleniyor && liste.veri === null);
  return (
    <section aria-label="İş ilanı takibi">
      <div className="sekme-basligi">
        <h2>İş ilanları</h2>
        <button type="button" className="ikincil" disabled={mesgul || durum.yukleniyor || liste.yukleniyor} onClick={yenile}>Yenile</button>
        {onTerminal !== undefined && durumVerisi !== null && (
          <button type="button" disabled={mesgul || kilitli || durum.yukleniyor || durumVerisi.suren !== null}
            onClick={() => void islemYap(
              () => istemci.cagir('ilan.baslat', {}, IlanSurenSemasi),
              (suren) => onTerminal(ilanTerminalSekmesi(suren)),
            )}>Şimdi tara</button>
        )}
      </div>
      {kapali && <p className="ipucu" role="status">İş ilanı takibi kapalı.</p>}
      {kilitli && <p className="ipucu" role="status">{KASA_KILITLI_METNI}</p>}
      {gorunenHata !== null && <p className="hata" role="alert">{gorunenHata}</p>}
      {ilkYukleme && <p className="ipucu" role="status">Yükleniyor…</p>}
      {durumVerisi !== null && <IlanOzeti durum={durumVerisi} />}
      {listeVerisi?.devami === true && <p className="ipucu">Son görülen {listeVerisi.ilanlar.length} ilan gösteriliyor. Daha eski ilanlar da var.</p>}
      {listeVerisi !== null && (listeVerisi.ilanlar.length === 0 ? <p className="ipucu">Henüz ilan yok.</p> : (
        <IlanTablosu ilanlar={listeVerisi.ilanlar} mesgul={mesgul || liste.yukleniyor}
          isaretle={(anahtar, durum) => void islemYap(
            () => istemci.cagir('ilan.isaretle', { anahtar, durum }, IlanIsaretleSonucuSemasi),
          )} />
      ))}
    </section>
  );
}
