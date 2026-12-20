// Finans > Özet "Tüm kayıtlar": 30 gün sınırı olmayan açık alacaklar, yenileme takvimi, tahsilat geçmişi.
// Yalnız prop alır; veri yerel müşteri yansımasından (`musteri.finansDokumu`) gelir. Para birimleri asla toplanmaz/çevrilmez.
import { hizmetTuruEtiketi, type FinansDokumuHizmetSatiri, type FinansDokumuOdemeSatiri, type MusteriFinansDokumuSonucu } from '@ofis/contracts';
import { kalanGunMetni, paraMetni, tarihMetni, zamanMetni } from '../../ortak/bicim.js';
import { dovizMetni, kurKaynakMetni, kurMetni, tahsilatMetni } from '../../ortak/kurGosterim.js';
import { ParaToplami } from '../../ortak/vadeGosterim.js';
import { BosDurum } from '../../tasarim/Durum.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { ayGruplari, paraToplamlari, type DokumSuzulmus } from './dokumMantik.js';

function MusteriAdi({ ad, arsivli }: { ad: string; arsivli: boolean }) {
  return <>{ad || '—'}{arsivli && <> <DurumRozeti ton="durgun" etiket="Arşivli" kucuk /></>}</>;
}

function Tutar({ o }: { o: FinansDokumuOdemeSatiri }) {
  return <span className="tek-satir">{o.tutar === null ? '—' : paraMetni(o.tutar.kurus, o.tutar.paraBirimi)}</span>;
}

function GrupToplami({ satirlar }: { satirlar: readonly FinansDokumuOdemeSatiri[] }) {
  const { kalemler, tutarsizAdet } = paraToplamlari(satirlar);
  const metin = [...kalemler.map((k) => paraMetni(k.kurus, k.paraBirimi)), ...(tutarsizAdet > 0 ? [`${tutarsizAdet} kalemin tutarı yok`] : [])].join(' · ');
  return <span className="t-meta">{satirlar.length} kalem{metin !== '' && ` · ${metin}`}</span>;
}

function Kirpma({ gosterilen, toplam, ad, aramaAcik }: { gosterilen: number; toplam: number; ad: string; aramaAcik: boolean }) {
  if (toplam <= gosterilen) return null;
  return <p className="t-meta">İlk {gosterilen} / {toplam} {ad} gösteriliyor{aramaAcik && '; arama yalnız gösterilenlerde yapılır'}.</p>;
}

/** Ödenmiş satırın TL tahsilatı; döviz tutarı yoksa da alınan TL görünür. */
function TahsilatEki({ o }: { o: FinansDokumuOdemeSatiri }) {
  const t = o.tahsilat;
  if (t === undefined) return null;
  const metin = o.tutar !== null ? tahsilatMetni(o.tutar, t)
    : `${dovizMetni(t.tutarKurus, t.paraBirimi)} alındı · kur ${kurMetni(t.kurE4, true)} (${kurKaynakMetni(t.kaynak, t.kurGunu)})`;
  return <div className="t-meta">{metin}</div>;
}

function AlacakTablosu({ satirlar, baslik }: { satirlar: readonly FinansDokumuOdemeSatiri[]; baslik: string }) {
  return (
    <div className="tablo-kaydirma" role="region" aria-label={`Açık alacaklar tablosu · ${baslik}`} tabIndex={0}>
      <table aria-label={`Açık alacaklar · ${baslik}`} className="para-tablo">
        <thead>
          <tr><th scope="col">Müşteri</th><th scope="col">Açıklama</th><th scope="col">Vade</th><th scope="col" className="sayi">Tutar</th></tr>
        </thead>
        <tbody>
          {satirlar.map((o) => (
            <tr key={o.id}>
              <th scope="row"><MusteriAdi ad={o.musteriAd} arsivli={o.musteriArsivli} /></th>
              <td>{o.aciklama || '—'}</td>
              <td><span className="tek-satir">{tarihMetni(o.vade)}</span><div className="t-meta tek-satir">{kalanGunMetni(o.kalanGun)}</div></td>
              <td className="sayi"><Tutar o={o} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function YenilemeTablosu({ satirlar }: { satirlar: readonly FinansDokumuHizmetSatiri[] }) {
  return (
    <div className="tablo-kaydirma" role="region" aria-label="Yenileme takvimi tablosu" tabIndex={0}>
      <table aria-label="Yenileme takvimi" className="para-tablo">
        <thead>
          <tr><th scope="col">Hizmet</th><th scope="col">Müşteri</th><th scope="col">Bitiş</th><th scope="col" className="sayi">Tutar</th></tr>
        </thead>
        <tbody>
          {satirlar.map((h) => (
            <tr key={h.id}>
              <th scope="row">{h.etiket || hizmetTuruEtiketi(h.tur)}{!!h.etiket && <div className="t-meta">{hizmetTuruEtiketi(h.tur)}</div>}</th>
              <td><MusteriAdi ad={h.musteriAd} arsivli={h.musteriArsivli} /></td>
              <td><span className="tek-satir">{tarihMetni(h.donemBitis)}</span><div className="t-meta tek-satir">{kalanGunMetni(h.kalanGun)}</div></td>
              <td className="sayi"><span className="tek-satir">{h.tutar === null ? '—' : paraMetni(h.tutar.kurus, h.tutar.paraBirimi)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TahsilatTablosu({ satirlar }: { satirlar: readonly FinansDokumuOdemeSatiri[] }) {
  return (
    <div className="tablo-kaydirma" role="region" aria-label="Tahsilat geçmişi tablosu" tabIndex={0}>
      <table aria-label="Tahsilat geçmişi" className="para-tablo">
        <thead>
          <tr><th scope="col">Müşteri</th><th scope="col">Açıklama</th><th scope="col">Ödeme tarihi</th><th scope="col" className="sayi">Tutar</th></tr>
        </thead>
        <tbody>
          {satirlar.map((o) => (
            <tr key={o.id}>
              <th scope="row"><MusteriAdi ad={o.musteriAd} arsivli={o.musteriArsivli} /></th>
              <td>{o.aciklama || '—'}</td>
              <td>{o.odemeTarihi !== null ? <span className="tek-satir">{tarihMetni(o.odemeTarihi)}</span> : <>
                <span className="tek-satir">Tarih bilinmiyor</span><div className="t-meta tek-satir">vade {tarihMetni(o.vade)}</div>
              </>}</td>
              <td className="sayi"><Tutar o={o} /><TahsilatEki o={o} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TumKayitlar({ dokum, suzulmus, aramaAcik }: { dokum: MusteriFinansDokumuSonucu; suzulmus: DokumSuzulmus; aramaAcik: boolean }) {
  const eslenmedi = dokum.durum === 'erisim_yok' && dokum.nesil === 0;
  if (eslenmedi) {
    return (
      <section aria-label="Tüm kayıtlar" className="para-bolum">
        <h3>Tüm kayıtlar</h3>
        <BosDurum metin="Müşteri kayıtları henüz eşitlenmedi; Müşteriler sekmesinden eşitleyin." />
      </section>
    );
  }
  const { alacaklar, yenilemeler, tahsilatlar } = suzulmus;
  const sayim = (s: number, t: number) => (aramaAcik ? <span className="t-meta"> · {s} eşleşen / {t}</span> : null);
  // Toplam kartları aramayla süzülmez; arama açıkken bunu adında söyler.
  const tumu = aramaAcik ? ', tüm kayıtlar' : '';
  return (
    <>
      {dokum.durum === 'eski' && <p className="t-meta">Tüm kayıtlar eski veri; son çekim {zamanMetni(dokum.cekildiAt)}.</p>}
      <section aria-label="Açık alacaklar" className="para-bolum">
        <h3>Açık alacaklar{sayim(alacaklar.length, dokum.alacaklar.length)}</h3>
        <div className="dokum-ozet">
          <ParaToplami toplam={dokum.acikToplam} ad={`Açık toplam (${dokum.alacakToplamAdedi} kalem${tumu})`} />
          <ParaToplami toplam={dokum.gecikmisToplam} ad={`Vadesi geçmiş (${dokum.gecikmisAdedi} kalem${tumu})`} ton="hata" />
        </div>
        <Kirpma gosterilen={dokum.alacaklar.length} toplam={dokum.alacakToplamAdedi} ad="alacak" aramaAcik={aramaAcik} />
        {alacaklar.length === 0
          ? <BosDurum metin={aramaAcik ? 'Eşleşen alacak yok.' : 'Açık alacak yok.'} />
          : ayGruplari(alacaklar).map((g) => (
            <div key={g.anahtar}>
              <h4 className="dokum-ay">{g.baslik} <GrupToplami satirlar={g.satirlar} /></h4>
              <AlacakTablosu satirlar={g.satirlar} baslik={g.baslik} />
            </div>
          ))}
      </section>
      <section aria-label="Yenileme takvimi" className="para-bolum">
        <h3>Yenileme takvimi{sayim(yenilemeler.length, dokum.yenilemeler.length)}</h3>
        <Kirpma gosterilen={dokum.yenilemeler.length} toplam={dokum.yenilemeToplamAdedi} ad="yenileme" aramaAcik={aramaAcik} />
        {yenilemeler.length === 0 ? <BosDurum metin={aramaAcik ? 'Eşleşen yenileme yok.' : 'Etkin hizmet yok.'} /> : <YenilemeTablosu satirlar={yenilemeler} />}
      </section>
      <section aria-label="Tahsilat geçmişi" className="para-bolum">
        <h3>Tahsilat geçmişi{sayim(tahsilatlar.length, dokum.tahsilatlar.length)}</h3>
        <Kirpma gosterilen={dokum.tahsilatlar.length} toplam={dokum.tahsilatToplamAdedi} ad="tahsilat" aramaAcik={aramaAcik} />
        {tahsilatlar.length === 0 ? <BosDurum metin={aramaAcik ? 'Eşleşen tahsilat yok.' : 'Tahsilat kaydı yok.'} /> : <TahsilatTablosu satirlar={tahsilatlar} />}
      </section>
    </>
  );
}
