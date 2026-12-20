import { EkIsler } from './EkIsler.js';
// Seçili müşteri detayı (aynı sekmede; "Geri" ile listeye döner). Teknik bağlar yerel olarak düzenlenebilir.
import { useEffect, useRef } from 'react';
import { hizmetTuruEtiketi, MusteriDetaySonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { kalanGunMetni, tarihMetni } from '../../ortak/bicim.js';
import { ParaToplami } from '../../ortak/vadeGosterim.js';
import { HataSeridi, Yukleniyor } from '../../tasarim/Durum.js';
import { DurumRozeti, SayacSeridi } from '../../tasarim/Rozet.js';
import { iliskiEtiketi, iliskiTonu, kesitZamaniMetni, ODEYEN_ETIKETLERI } from './musteriGosterim.js';
import { OdemeTablosu, TeklifTablosu } from './OdemeTablosu.js';
import { FaturaTablosu } from './FaturaTablosu.js';
import { TeknikBaglar } from './TeknikBaglar.js';
import { BakimSeridi } from './BakimSeridi.js';
import { VarlikTablosu } from './VarlikTablosu.js';
import { YerelBilgi } from './YerelBilgi.js';

export function MusteriDetay({ musteriId, onGeri, aktif = true }: { musteriId: string; onGeri: () => void; aktif?: boolean }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('musteri.detay', { musteriId }, MusteriDetaySonucuSemasi),
    `musteri-detay-${musteriId}`,
    aktif && !kayitModu,
    musteriId,
  );

  const geriRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { geriRef.current?.focus(); }, []);

  useEffect(() => olaylar.dinle((o) => { if (o.type === 'musteri.guncellendi') yenile(); }));

  const gizli = kayitModu || veri?.gizli === true;
  const musteri = veri?.musteri ?? null;

  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <button ref={geriRef} type="button" className="ikincil" onClick={onGeri}>Geri</button>
        <h2>{gizli || musteri === null ? 'Müşteri detayı' : (musteri.ad || 'İsimsiz müşteri')}</h2>
        {!gizli && musteri !== null && (
          <>
            <DurumRozeti ton={iliskiTonu(musteri.iliski)} etiket={iliskiEtiketi(musteri.iliski)} kucuk />
            <span className="t-cip">{musteri.crmDurumu}</span>
            {musteri.arsivli && <DurumRozeti ton="durgun" etiket="Arşivli" kucuk />}
            {musteri.kaynaktaSilindi && <DurumRozeti ton="hata" etiket="Kaynakta silindi" kucuk />}
          </>
        )}
      </div>
      {hata !== null && <HataSeridi metin={hata} yenidenDene={yenile} mesgul={yukleniyor} />}
      {gizli ? <p role="status">Kayıt modunda gizli</p> : (
        <>
          {yukleniyor && veri === null && <Yukleniyor metin="Yükleniyor…" />}
          {veri !== null && musteri !== null && (
            <>
              <div className="sekme-basligi">
                {musteri.sirket !== null && <span className="t-meta">{musteri.sirket}</span>}
                <span className="t-meta">{kesitZamaniMetni(veri.kesitAt, veri.cekildiAt)}</span>
              </div>
              {veri.kirpildi === true && (
                <p className="t-meta">Bazı hizmet veya teklif satırları üst sınır nedeniyle kırpıldı.</p>
              )}
              <section aria-label="Özet">
                <h3>Özet</h3>
                <SayacSeridi etiket="Müşteri özeti" kalemler={[
                  { ton: 'surec', sayi: musteri.hizmetAdedi, etiket: 'Etkin hizmet' },
                  { ton: 'uyari', sayi: musteri.sahiplikBelirsizAdedi, etiket: 'Sahipliği belirsiz' },
                  { ton: 'hata', sayi: musteri.gecikmisOdemeAdedi, etiket: 'Gecikmiş ödeme' },
                  { ton: 'durgun', sayi: veri.teklifler.length, etiket: 'Teklif' },
                ]} />
                <div className="t-toplamlar">
                  <ParaToplami ad="Açık alacak" toplam={musteri.acikAlacak} ton="iyi" />
                  <div className="t-kart">
                    <h4 className="t-kart-baslik">Sonraki yenileme</h4>
                    {musteri.sonrakiYenileme === null ? <p className="t-tutar">—</p> : (
                      <>
                        <p className="t-tutar">{tarihMetni(musteri.sonrakiYenileme.bitisGun)}</p>
                        <p className="t-meta">
                          {hizmetTuruEtiketi(musteri.sonrakiYenileme.tur)} · {kalanGunMetni(musteri.sonrakiYenileme.kalanGun)}
                          {' · '}Ödeyen: {ODEYEN_ETIKETLERI[musteri.sonrakiYenileme.odeyen]}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </section>
              <section aria-label="12 aylık görünüm">
                <h3>12 aylık görünüm</h3>
                <BakimSeridi musteriId={musteriId} aktif={aktif} />
              </section>
              <section aria-label="Varlıklar">
                <h3>Varlıklar</h3>
                <VarlikTablosu hizmetler={veri.hizmetler} />
              </section>
              <YerelBilgi musteriId={musteriId} hizmetler={veri.hizmetler} aktif={aktif} />
              <section aria-label="Ödemeler">
                <h3>Ödemeler</h3>
                <OdemeTablosu odemeler={veri.odemeler} toplamAdet={veri.odemeToplamAdedi} />
              </section>
              <section aria-label="Faturalar"><h3>Faturalar</h3><FaturaTablosu faturalar={veri.faturalar ?? []} /></section>
              <section aria-label="Teklifler">
                <h3>Teklifler</h3>
                <TeklifTablosu teklifler={veri.teklifler} />
              </section>
              <EkIsler musteriId={musteriId} aktif={aktif} />
              <TeknikBaglar musteriId={musteriId} aktif={aktif} />
            </>
          )}
        </>
      )}
    </div>
  );
}
