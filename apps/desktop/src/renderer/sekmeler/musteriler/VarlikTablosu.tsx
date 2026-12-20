// Müşteri detayındaki varlıklar (hizmetler) tablosu: sahiplik rozetleri, "Müşteri öder" tutar kuralı, silinmiş satır.
import { BosDurum } from '../../tasarim/Durum.js';
import { hizmetTuruEtiketi, type MusteriHizmetSatiri } from '@ofis/contracts';
import { kalanGunMetni, paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import {
  HESAP_SAHIBI_ETIKETLERI, HESAP_SAHIBI_TONU, ODEYEN_ETIKETLERI, ODEYEN_TONU,
  YANSITMA_ETIKETLERI, YANSITMA_TONU,
} from './musteriGosterim.js';

export function VarlikTablosu({ hizmetler }: { hizmetler: readonly MusteriHizmetSatiri[] }) {
  if (hizmetler.length === 0) return <BosDurum metin="Kayıtlı hizmet yok." />;
  return (
    <div className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="Varlıklar tablosu" tabIndex={0}>
      <table aria-label="Varlıklar" className="musteri-tablo">
        <thead>
          <tr>
            <th scope="col">Tür</th>
            <th scope="col">Etiket</th>
            <th scope="col">Bitiş</th>
            <th scope="col">Tutar</th>
            <th scope="col">Hesap sahibi</th>
            <th scope="col">Ödeyen</th>
            <th scope="col">Yansıtma</th>
          </tr>
        </thead>
        <tbody>
          {hizmetler.map((h) => (
            <tr key={h.id} className={h.kaynaktaSilindi ? 'musteri-silindi' : undefined} data-silindi={h.kaynaktaSilindi ? 'true' : undefined}>
              <th scope="row">
                <span>{hizmetTuruEtiketi(h.tur)}</span>
                {(!h.aktif || h.kaynaktaSilindi) && (
                  <div className="musteri-rozetler">
                    {!h.aktif && <DurumRozeti ton="durgun" etiket="Pasif" kucuk />}
                    {h.kaynaktaSilindi && <DurumRozeti ton="hata" etiket="Kaynakta silindi" kucuk />}
                  </div>
                )}
              </th>
              <td>
                {h.etiket ?? '—'}
                {h.saglayici !== null && <div className="t-meta">{h.saglayici}</div>}
              </td>
              <td>
                <span className="tek-satir">{tarihMetni(h.donemBitis)}</span>
                <div className="t-meta tek-satir">
                  {kalanGunMetni(h.kalanGun)}{h.donemYil > 1 && ` · ${h.donemYil} yıl`}
                </div>
              </td>
              <td>
                {h.odeyen === 'musteri'
                  ? <span className="t-meta tek-satir">Müşteri öder</span>
                  : h.tutar !== null
                    ? <span className="tek-satir">{paraMetni(h.tutar.kurus, h.tutar.paraBirimi)}</span>
                    : '—'}
              </td>
              <td><DurumRozeti ton={HESAP_SAHIBI_TONU[h.hesapSahibi]} etiket={HESAP_SAHIBI_ETIKETLERI[h.hesapSahibi]} kucuk /></td>
              <td><DurumRozeti ton={ODEYEN_TONU[h.odeyen]} etiket={ODEYEN_ETIKETLERI[h.odeyen]} kucuk /></td>
              <td><DurumRozeti ton={YANSITMA_TONU[h.yansitma]} etiket={YANSITMA_ETIKETLERI[h.yansitma]} kucuk /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
