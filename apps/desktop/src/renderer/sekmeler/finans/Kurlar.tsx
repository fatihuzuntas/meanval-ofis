// Finans'ta küçük Kurlar listesi: son TCMB bültenleri ve elle girilen kurlar (salt okuma, `kur.liste`).
// Kayıt modunda hiç çizilmez; tutar ve kur modele gitmez.
import { KurListeSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { kurGunuMetni, kurMetni } from '../../ortak/kurGosterim.js';
import { tarihMetni } from '../../ortak/bicim.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../../tasarim/Durum.js';

const KAYNAK_ETIKETLERI = { tcmb: 'TCMB', elle: 'Elle girildi' } as const;
const KUR_SATIRI_SAYISI = 24;

export function Kurlar({ aktif }: { aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('kur.liste', { limit: KUR_SATIRI_SAYISI }, KurListeSonucuSemasi), 'kur-liste', aktif && !kayitModu,
  );
  if (kayitModu || veri?.gizli === true) return null;
  // Başlıktaki bülten günü listedeki en yeni TCMB satırıdır; `sonBasariliGun` çekimin yapıldığı gündür.
  const sonBulten = veri?.kurlar.find((k) => k.kaynak === 'tcmb')?.gun;
  return (
    <section aria-label="Kurlar" className="para-bolum">
      <h3>Kurlar{sonBulten !== undefined && <span className="t-meta"> · son bülten {tarihMetni(sonBulten)}</span>}
        {veri?.sonBasariliGun != null && <span className="t-meta"> · son çekim {tarihMetni(veri.sonBasariliGun)}</span>}</h3>
      {hata !== null && <HataSeridi metin={hata} yenidenDene={yenile} mesgul={yukleniyor} />}
      {veri === null && hata === null && <Yukleniyor metin="Kurlar yükleniyor…" satir={2} />}
      {veri !== null && veri.kurlar.length === 0 && <BosDurum metin="Henüz kur yok; döviz alacağı olunca TCMB bülteni çekilir." />}
      {veri !== null && veri.kurlar.length > 0 && (
        <div className="tablo-kaydirma" role="region" aria-label="Kurlar tablosu" tabIndex={0}>
          <table aria-label="Kurlar" className="para-tablo">
            <thead>
              <tr><th scope="col">Gün</th><th scope="col">Para</th><th scope="col" className="sayi">Kur (TL)</th><th scope="col">Kaynak</th></tr>
            </thead>
            <tbody>
              {veri.kurlar.map((k) => (
                <tr key={`${k.gun}-${k.para}-${k.kaynak}`}>
                  <td><span className="tek-satir">{kurGunuMetni(k.gun)}</span></td>
                  <td>{k.para}</td>
                  <td className="sayi">{kurMetni(k.kurE4)}</td>
                  <td>{KAYNAK_ETIKETLERI[k.kaynak]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
