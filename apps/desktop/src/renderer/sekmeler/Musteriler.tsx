// Müşteriler sekmesi (Para grubu): Showcase tam kesitinin yerel yansımasından salt-okunur liste ve detay.
// Kayıt modunda liste ve detay gizlidir; müşteri adı ve tutar hiçbir log/olay yüküne yazılmaz.
import { useEffect, useRef, useState } from 'react';
import {
  BakimDurumSonucuSemasi, hizmetTuruEtiketi, MusteriEksiklerSonucuSemasi, MusteriEsitleSonucuSemasi, MusteriListeSonucuSemasi, type BakimRozeti, type MusteriListeSatiri,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { aramaAktifMi } from '../ortak/arama.js';
import { kalanGunMetni, tarihMetni } from '../ortak/bicim.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../tasarim/Durum.js';
import { Ikon } from '../tasarim/Ikon.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import { rozetHaritasi } from './musteriler/bakimGosterim.js';
import { Eksikler } from './musteriler/eksikler/Eksikler.js';
import { Netlestirme } from './musteriler/netlestirme/Netlestirme.js';
import { MusteriDetay } from './musteriler/MusteriDetay.js';
import {
  iliskiEtiketi, iliskiTonu, kesitZamaniMetni, musteriAramaSuz, paraToplamiParcalari, yillikUcretGosterim,
  YANSIMA_DURUMU_ETIKETLERI, YANSIMA_DURUMU_TONU, yansimaHataMetni,
} from './musteriler/musteriGosterim.js';
import './finans/para.css';
import './musteriler/musteriler.css';

function AcikAlacakHucresi({ m }: { m: MusteriListeSatiri }) {
  const parcalar = paraToplamiParcalari(m.acikAlacak);
  const diger = m.acikAlacak.digerParaAdedi ?? 0;
  if (parcalar.length === 0 && m.acikAlacak.eksikTutarAdedi === 0 && diger === 0) return <>—</>;
  return (
    <>
      {parcalar.length > 0 && (
        <ul className="musteri-tutar-listesi">
          {parcalar.map((p) => <li key={p.paraBirimi} className="tek-satir">{p.metin}</li>)}
        </ul>
      )}
      {m.acikAlacak.eksikTutarAdedi > 0 && <div className="t-meta">{m.acikAlacak.eksikTutarAdedi} tutar eksik</div>}
      {diger > 0 && <div className="t-meta">{diger} kalem başka para biriminde</div>}
    </>
  );
}

function MusteriSatiri({ m, onSec, rozet }: { m: MusteriListeSatiri; onSec: (id: string) => void; rozet: BakimRozeti | undefined }) {
  const yillik = yillikUcretGosterim(rozet);
  return (
    <tr className={m.kaynaktaSilindi ? 'musteri-silindi' : undefined} data-silindi={m.kaynaktaSilindi ? 'true' : undefined}>
      <th scope="row">
        <button type="button" className="ikincil kucuk musteri-ad-dugme" data-musteri-id={m.id} onClick={() => onSec(m.id)}>{m.ad || 'İsimsiz müşteri'}</button>
        {m.sirket !== null && <div className="t-meta">{m.sirket}</div>}
        {(m.arsivli || m.kaynaktaSilindi) && (
          <div className="musteri-rozetler">
            {m.arsivli && <DurumRozeti ton="durgun" etiket="Arşivli" kucuk />}
            {m.kaynaktaSilindi && <DurumRozeti ton="hata" etiket="Kaynakta silindi" kucuk />}
          </div>
        )}
      </th>
      <td><DurumRozeti ton={iliskiTonu(m.iliski)} etiket={iliskiEtiketi(m.iliski)} kucuk /></td>
      <td>
        {m.sonrakiYenileme === null ? '—' : (
          <>
            <div>{hizmetTuruEtiketi(m.sonrakiYenileme.tur)}</div>
            <div className="t-meta tek-satir">
              {tarihMetni(m.sonrakiYenileme.bitisGun)} · {kalanGunMetni(m.sonrakiYenileme.kalanGun)}
            </div>
            {m.sonrakiYenileme.odeyen === 'musteri' && (
              <div className="musteri-rozetler"><DurumRozeti ton="durgun" etiket="Müşteri öder" kucuk /></div>
            )}
          </>
        )}
      </td>
      <td><AcikAlacakHucresi m={m} />{(m.kesilmemisFaturaAdedi ?? 0) > 0 && <div className="t-meta">{m.kesilmemisFaturaAdedi} kesilmemiş fatura</div>}</td>
      <td>
        {m.gecikmisOdemeAdedi > 0
          ? <DurumRozeti ton="hata" etiket={`${m.gecikmisOdemeAdedi} gecikmiş`} kucuk />
          : '0'}
      </td>
      <td>
        {m.sahiplikBelirsizAdedi > 0
          ? <DurumRozeti ton="uyari" etiket={`${m.sahiplikBelirsizAdedi} belirsiz`} kucuk />
          : '0'}
      </td>
      <td>{yillik === null ? '—' : <DurumRozeti ton={yillik.ton} etiket={yillik.etiket} kucuk />}</td>
    </tr>
  );
}

type Gorunum = 'liste' | 'netlestirme' | 'eksikler';

/** Görünüm sekmeleri; Eksikler'in yanında düzeltilebilir eksik sayısı. */
function Gezgin({ gorunum, sec, eksikSayisi }: { gorunum: Gorunum; sec: (g: Gorunum) => void; eksikSayisi: number }) {
  const akim = (g: Gorunum) => (gorunum === g ? { 'aria-current': 'page' as const } : { onClick: () => sec(g) });
  return (
    <nav aria-label="Müşteri görünümü">
      <button {...akim('liste')}>Liste</button> <button {...akim('netlestirme')}>Netleştirme</button>{' '}
      <button {...akim('eksikler')}>Eksikler{eksikSayisi > 0 && <> <DurumRozeti ton="uyari" etiket={String(eksikSayisi)} kucuk /></>}</button>
    </nav>
  );
}

export function Musteriler({ aktif, onayAc = () => undefined }: { aktif: boolean; onayAc?: (oneriId: number) => void }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const [gorunum, setGorunum] = useState<Gorunum>('liste');
  const [seciliId, setSeciliId] = useState<string | null>(null);
  const sonAcilanRef = useRef<string | null>(null);
  const listeRef = useRef<HTMLDivElement | null>(null);
  const [tumu, setTumu] = useState(false);
  const [arama, setArama] = useState('');
  const [esitleniyor, setEsitleniyor] = useState(false);
  const [esitleHata, setEsitleHata] = useState<string | null>(null);

  const kapsam = tumu ? 'tumu' : 'etkin';
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('musteri.liste', { kapsam }, MusteriListeSonucuSemasi),
    `musteriler-${kapsam}`,
    aktif && seciliId === null && gorunum === 'liste',
  );

  // Yıllık ücret rozeti ikincil veri: alınamazsa hücre "—" kalır, liste hata göstermez.
  const bakim = useVeri(
    () => istemci.cagir('bakim.durum', {}, BakimDurumSonucuSemasi),
    'bakim-durum-liste',
    aktif && !kayitModu && seciliId === null && gorunum === 'liste',
  );
  const bakimYenile = bakim.yenile;
  // Eksikler: sekme rozeti için görünüm bağımsız yüklenir; yansımadan türetilir, kayıt modunda hiç istenmez.
  const eksik = useVeri(() => istemci.cagir('musteri.eksikler', {}, MusteriEksiklerSonucuSemasi), 'musteri-eksikler', aktif && !kayitModu);
  const eksikYenile = eksik.yenile;
  const eksikSayisi = kayitModu || eksik.veri?.gizli === true ? 0 : eksik.veri?.sayilar.yazilabilir ?? 0;
  const rozetler = rozetHaritasi(bakim.veri?.gizli === true ? undefined : bakim.veri?.musteriler);

  useEffect(() => olaylar.dinle((o) => {
    if (o.type === 'musteri.guncellendi') {
      setEsitleHata(null);
      yenile();
      bakimYenile();
      eksikYenile();
    }
    if (o.type === 'oneri.guncellendi') eksikYenile();
  }));

  // Geri sonrası odak, son açılan müşterinin ad düğmesine döner.
  useEffect(() => {
    if (seciliId !== null || sonAcilanRef.current === null) return;
    const id = sonAcilanRef.current;
    const dugme = Array.from(listeRef.current?.querySelectorAll<HTMLElement>('[data-musteri-id]') ?? []).find((e) => e.dataset['musteriId'] === id);
    if (dugme !== undefined) {
      dugme.focus();
      sonAcilanRef.current = null;
    }
  });

  if (gorunum === 'netlestirme') return <div className="sekme-icerigi"><Gezgin gorunum={gorunum} sec={setGorunum} eksikSayisi={eksikSayisi} /><Netlestirme aktif={aktif} /></div>;

  if (seciliId !== null && !kayitModu) {
    return <MusteriDetay musteriId={seciliId} aktif={aktif} onGeri={() => setSeciliId(null)} />;
  }

  const gizli = kayitModu || veri?.gizli === true;
  const esitleMe = esitleniyor || veri?.esitleniyor === true;
  const aramaAcik = aramaAktifMi(arama);
  const satirlar = musteriAramaSuz(veri?.musteriler ?? [], arama);
  const gosterilenHata = esitleHata ?? hata;
  const veriAlinamadi = veri?.durum === 'erisim_yok' && veri.kesitAt === null;

  async function elleYenile() {
    if (esitleMe || gizli) return;
    setEsitleniyor(true);
    setEsitleHata(null);
    const s = await istemci.cagir('musteri.esitle', {}, MusteriEsitleSonucuSemasi);
    setEsitleniyor(false);
    if (s === null) return;
    if (!s.ok) {
      setEsitleHata(hataMetni(s));
      return;
    }
    yenile();
    eksikYenile();
  }

  if (gorunum === 'eksikler') {
    return (
      <div className="sekme-icerigi">
        <Gezgin gorunum={gorunum} sec={setGorunum} eksikSayisi={eksikSayisi} />
        <div className="sekme-basligi">
          <h2>Eksikler</h2>
          <button type="button" className="ikincil" disabled={eksik.yukleniyor || esitleMe || kayitModu} onClick={() => void elleYenile()}>
            {esitleMe ? 'Yenileniyor…' : 'Yenile'}
          </button>
        </div>
        {esitleHata !== null && <HataSeridi metin={esitleHata} kapat={() => setEsitleHata(null)} />}
        <Eksikler veri={eksik.veri} hata={eksik.hata} yukleniyor={eksik.yukleniyor} yenile={eksikYenile} gizli={kayitModu} aktif={aktif} onayAc={onayAc} />
      </div>
    );
  }

  return (
    <div className="sekme-icerigi">
      <Gezgin gorunum={gorunum} sec={setGorunum} eksikSayisi={eksikSayisi} />
      <div className="sekme-basligi">
        <h2>Müşteriler</h2>
        <button type="button" className="ikincil" disabled={yukleniyor || esitleMe || gizli} onClick={() => void elleYenile()}>
          {esitleMe ? 'Yenileniyor…' : 'Yenile'}
        </button>
      </div>
      {gosterilenHata !== null && <HataSeridi metin={gosterilenHata} mesgul={yukleniyor} {...(esitleHata === null ? { yenidenDene: yenile } : { kapat: () => setEsitleHata(null) })} />}
      {gizli ? <p role="status">Kayıt modunda gizli</p> : (
        <>
          {veri === null && hata === null && (
            <Yukleniyor metin="Yükleniyor…" />
          )}
          {veri !== null && (
            <>
              <div className="sekme-basligi para-durum">
                {veri.durum !== 'eski' && veri.durum !== 'erisim_yok' && (
                  <DurumRozeti ton={YANSIMA_DURUMU_TONU[veri.durum]} etiket={YANSIMA_DURUMU_ETIKETLERI[veri.durum]} />
                )}
                <span className="t-meta">{kesitZamaniMetni(veri.kesitAt, veri.cekildiAt)}</span>
              </div>
              {veri.durum === 'eski' && (
                <p className="t-serit" data-ton="uyari" role="status">
                  <Ikon ad="ucgen" />
                  Eski veri gösteriliyor; son eşitleme güncel değil.
                  {veri.sonHata !== null && ` (${yansimaHataMetni(veri.sonHata.kod)})`}
                </p>
              )}
              {veri.durum === 'erisim_yok' && (
                <p className="t-serit" data-ton="uyari" role="status">
                  <Ikon ad="ucgen" />
                  Showcase defter erişimi yok.
                  {veri.sonHata !== null && ` (${yansimaHataMetni(veri.sonHata.kod)})`}
                </p>
              )}
              {veri.kirpildi === true && (
                <p className="t-meta">Liste üst sınıra ulaştı; sondaki müşteriler gösterilmiyor.</p>
              )}
              <div className="musteri-araclar">
                <AramaKutusu deger={arama} degisti={setArama} ad="Müşterilerde ara" sonuc={aramaAcik ? satirlar.length : undefined} kisayol={aktif} />
                <label className="satir-etiketi">
                  <input type="checkbox" checked={tumu} onChange={(e) => setTumu(e.target.checked)} />
                  Arşivliler ve silinenler
                </label>
              </div>
              {satirlar.length === 0 ? (
                <BosDurum metin={aramaAcik ? 'Eşleşen yok' : veriAlinamadi ? 'Müşteri verisi henüz alınamadı.' : 'Kayıtlı müşteri yok.'} />
              ) : (
                <div ref={listeRef} className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="Müşteriler tablosu" tabIndex={0}>
                  <table aria-label="Müşteriler" className="musteri-tablo para-tablo">
                    <thead>
                      <tr>
                        <th scope="col">Müşteri</th>
                        <th scope="col">İlişki</th>
                        <th scope="col">Sonraki yenileme</th>
                        <th scope="col">Açık alacak</th>
                        <th scope="col">Gecikmiş</th>
                        <th scope="col">Belirsiz sahiplik</th>
                        <th scope="col">Yıllık ücret</th>
                      </tr>
                    </thead>
                    <tbody>
                      {satirlar.map((m) => <MusteriSatiri key={m.id} m={m} onSec={(id) => { sonAcilanRef.current = id; setSeciliId(id); }} rozet={rozetler.get(m.id)} />)}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
