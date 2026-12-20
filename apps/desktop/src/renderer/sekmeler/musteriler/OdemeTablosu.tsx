// Müşteri detayındaki ödemeler ve teklifler tabloları (salt okunur; kaynakta silinen satır soluk ve rozetli).
import { FATURA_DURUM_ETIKETLERI } from '../finans/faturaGosterim.js';
import { BosDurum } from '../../tasarim/Durum.js';
import type { MusteriOdemeSatiri, MusteriTeklifSatiri } from '@ofis/contracts';
import { kalanGunMetni, paraMetni, tarihMetni, zamanMetni } from '../../ortak/bicim.js';
import { tahsilatMetni } from '../../ortak/kurGosterim.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { odemeDurumuGosterim, TEKLIF_DURUMU_ETIKETLERI, TEKLIF_DURUMU_TONU } from './musteriGosterim.js';

export function OdemeTablosu({ odemeler, toplamAdet }: { odemeler: readonly MusteriOdemeSatiri[]; toplamAdet: number }) {
  if (odemeler.length === 0) return <BosDurum metin="Ödeme kaydı yok." />;
  return (
    <>
      {toplamAdet > odemeler.length && (
        <p className="t-meta">İlk {odemeler.length} / {toplamAdet} ödeme gösteriliyor.</p>
      )}
      <div className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="Ödemeler tablosu" tabIndex={0}>
        <table aria-label="Ödemeler" className="musteri-tablo">
          <thead>
            <tr>
              <th scope="col">Açıklama</th>
              <th scope="col">Durum</th>
              <th scope="col">Vade</th>
              <th scope="col">Ödeme tarihi</th>
              <th scope="col" className="sayi">Tutar</th>
            </tr>
          </thead>
          <tbody>
            {odemeler.map((o) => {
              const d = odemeDurumuGosterim(o);
              return (
                <tr key={o.id} className={o.kaynaktaSilindi ? 'musteri-silindi' : undefined} data-silindi={o.kaynaktaSilindi ? 'true' : undefined}>
                  <th scope="row">
                    <span>{o.aciklama || '—'}</span>
                    {o.kaynaktaSilindi && (
                      <div className="musteri-rozetler">
                        <DurumRozeti ton="hata" etiket="Kaynakta silindi" kucuk />
                      </div>
                    )}
                  </th>
                  <td><DurumRozeti ton={d.ton} etiket={d.etiket} kucuk /> {o.fatura ? <DurumRozeti ton="surec" etiket={`Fatura: ${FATURA_DURUM_ETIKETLERI[o.fatura.durum]}`} kucuk /> : o.faturaMuaf ? <DurumRozeti ton="durgun" etiket="Fatura gerekmez" kucuk /> : null}</td>
                  <td>
                    <span className="tek-satir">{tarihMetni(o.vade)}</span>
                    {o.durum !== 'odendi' && <div className="t-meta tek-satir">{kalanGunMetni(o.kalanGun)}</div>}
                  </td>
                  <td><span className="tek-satir">{o.odemeTarihi === null ? '—' : tarihMetni(o.odemeTarihi)}</span></td>
                  <td className="sayi"><span className="tek-satir">{o.tutar === null ? '—' : paraMetni(o.tutar.kurus, o.tutar.paraBirimi)}</span>
                    {o.tutar !== null && o.tahsilat !== undefined && <div className="t-meta">{tahsilatMetni(o.tutar, o.tahsilat)}</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function TeklifTablosu({ teklifler }: { teklifler: readonly MusteriTeklifSatiri[] }) {
  if (teklifler.length === 0) return <BosDurum metin="Teklif kaydı yok." />;
  return (
    <div className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="Teklifler tablosu" tabIndex={0}>
      <table aria-label="Teklifler" className="musteri-tablo">
        <thead>
          <tr>
            <th scope="col">Başlık</th>
            <th scope="col">Durum</th>
            <th scope="col" className="sayi">Toplam</th>
            <th scope="col">Geçerlilik</th>
            <th scope="col">Oluşturma</th>
          </tr>
        </thead>
        <tbody>
          {teklifler.map((t) => (
            <tr key={t.id} className={t.kaynaktaSilindi ? 'musteri-silindi' : undefined} data-silindi={t.kaynaktaSilindi ? 'true' : undefined}>
              <th scope="row">
                <span>{t.baslik || '—'}</span>
                {t.kaynaktaSilindi && (
                  <div className="musteri-rozetler">
                    <DurumRozeti ton="hata" etiket="Kaynakta silindi" kucuk />
                  </div>
                )}
              </th>
              <td><DurumRozeti ton={TEKLIF_DURUMU_TONU[t.durum]} etiket={TEKLIF_DURUMU_ETIKETLERI[t.durum]} kucuk /></td>
              <td className="sayi"><span className="tek-satir">{t.toplam === null ? '—' : paraMetni(t.toplam.kurus, t.toplam.paraBirimi)}</span></td>
              <td><span className="tek-satir">{t.gecerlilik === null ? '—' : tarihMetni(t.gecerlilik)}</span></td>
              <td><span className="tek-satir">{t.olusturmaAt === null ? '—' : zamanMetni(t.olusturmaAt)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
