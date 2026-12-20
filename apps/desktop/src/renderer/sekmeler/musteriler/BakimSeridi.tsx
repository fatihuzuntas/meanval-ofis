// Müşteri detayında 12 aylık bakım görünümü: dört satırlı tablo + takvim adımı + bekçi rozeti.
// Renk tek sinyal değil: her hücre metin taşır, rozet ikon + etiket.
import { useEffect } from 'react';
import { BakimDurumSonucuSemasi, BakimSeritSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../../tasarim/Durum.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { BAKIM_ROZET_ETIKETLERI, BAKIM_ROZET_TONU, KALEM_TURU_ETIKETLERI, rozetHaritasi, TAKVIM_ADIMI_ETIKETLERI, TAKVIM_ADIMI_TONU } from './bakimGosterim.js';
import { seritYerlesimi } from './bakimYerlesim.js';

export function BakimSeridi({ musteriId, aktif }: { musteriId: string; aktif: boolean }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const etkin = aktif && !kayitModu;
  const serit = useVeri(() => istemci.cagir('bakim.serit', { musteriId }, BakimSeritSonucuSemasi), `bakim-serit-${musteriId}`, etkin, musteriId);
  const durum = useVeri(() => istemci.cagir('bakim.durum', {}, BakimDurumSonucuSemasi), 'bakim-durum-detay', etkin);
  const seritYenile = serit.yenile;
  const durumYenile = durum.yenile;
  useEffect(() => olaylar.dinle((o) => {
    if (o.type === 'musteri.guncellendi' || o.type === 'oneri.guncellendi') { seritYenile(); durumYenile(); }
  }));

  if (kayitModu || serit.veri?.gizli === true) return <p role="status">Kayıt modunda gizli</p>;
  const veri = serit.veri;
  const rozet = rozetHaritasi(durum.veri?.musteriler).get(musteriId);
  const yerlesim = veri === null ? null : seritYerlesimi(veri);
  return (
    <>
      {rozet !== undefined && <p><DurumRozeti ton={BAKIM_ROZET_TONU[rozet]} etiket={BAKIM_ROZET_ETIKETLERI[rozet]} /></p>}
      {serit.hata !== null && <HataSeridi metin={serit.hata} yenidenDene={serit.yenile} mesgul={serit.yukleniyor} />}
      {veri === null && serit.hata === null && <Yukleniyor metin="12 aylık görünüm yükleniyor…" />}
      {veri !== null && yerlesim !== null && (
        <>
          {veri.kirpildi === true && <p className="t-meta">Görünüm üst sınır nedeniyle kırpıldı.</p>}
          {veri.bakim === null && <BosDurum metin="Etkin bakım satırı yok; alacaklar ve bitişler yine de gösterilir." />}
          {yerlesim.aylar.length === 0 ? <BosDurum metin="Gösterilecek dönem yok." /> : (
            <div className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="12 aylık görünüm tablosu" tabIndex={0}>
              <table aria-label="12 aylık görünüm" className="musteri-tablo para-tablo bakim-serit">
                <thead>
                  <tr>
                    <th scope="col">Satır</th>
                    {yerlesim.aylar.map((a) => <th key={a.ay} scope="col">{a.etiket}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {yerlesim.satirlar.map((s) => (
                    <tr key={s.anahtar}>
                      <th scope="row">{s.baslik}</th>
                      {s.hucreler.map((h, i) => (
                        <td key={yerlesim.aylar[i]?.ay ?? i}>
                          {h.length === 0 ? <span aria-label="boş">—</span> : (
                            <ul className="musteri-tutar-listesi">
                              {h.map((o, n) => <li key={n} className="bakim-oge" data-ton={o.ton}>{o.metin}</li>)}
                            </ul>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {veri.adimlar.length > 0 && (
            <ul className="musteri-rozetler" aria-label="Takvim adımları">
              {veri.adimlar.map((a) => (
                <li key={a.hizmetId} className="t-cip">
                  {KALEM_TURU_ETIKETLERI[a.kalemTuru]}
                  {a.adim !== null && <> · <DurumRozeti ton={TAKVIM_ADIMI_TONU[a.adim]} etiket={TAKVIM_ADIMI_ETIKETLERI[a.adim]} kucuk /></>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
