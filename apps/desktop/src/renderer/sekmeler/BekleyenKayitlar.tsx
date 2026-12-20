// Yarım kalan kayıtlar: onay bekleyen kart, makbuzu alınmamış yazım ya da bekleyen proje kurulumu
// (host `intake.durum {bekleyen}`), ardından onaya gelmemiş yarım taslaklar (`intake.taslaklar`) son düzenleme sırasıyla.
// Oturum kimliği renderer'da kalmadığında buradan geri dönülür. Kayıt listesi ad taşımaz (Kayıt N);
// taslak etiketi (iş/firma adı) yalnız kayıt modu kapalıyken host'tan gelir ve gösterilir.
import { IntakeBekleyenOturumlarSemasi, IntakeYarimTaslaklarSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { zamanMetni } from '../ortak/bicim.js';

interface Props {
  mesgul: boolean;
  kayitModu: boolean;
  /** `taslakMi`: onaya gelmemiş taslak (kart yok, form sorularıyla açılır). */
  onDevam(oturumId: string, taslakMi: boolean): void;
}

export function BekleyenKayitlar({ mesgul, kayitModu, onDevam }: Props) {
  const { istemci } = useOfis();
  // Host bu metodu bilmiyorsa ya da hata verirse kart sessizce hiç görünmez.
  const { veri } = useVeri(() => istemci.cagir('intake.durum', { bekleyen: true }, IntakeBekleyenOturumlarSemasi), 'intake-bekleyen');
  const ayri = useVeri(() => istemci.cagir('intake.taslaklar', {}, IntakeYarimTaslaklarSemasi), 'intake-taslaklar');
  const liste = veri?.oturumlar ?? [];
  // Ara sürüm host'u taslakları bekleyen listesinde verir; metodu bilmeyen host'ta oradan okunur.
  const taslaklar = ayri.veri?.taslaklar ?? veri?.taslaklar ?? [];
  if (liste.length === 0 && taslaklar.length === 0) return null;
  return (
    <section className="kart" aria-label="Yarım kalan kayıtlar">
      <h3>Yarım kalan kayıtlar</h3>
      {liste.length > 0 && (
        <ul>
          {liste.map((o, i) => (
            <li key={o.oturumId}>
              Kayıt {i + 1}: {o.tekrar ? 'CRM yazımının sonucu bekleniyor'
                : o.kurulum === 'proje_kurulumu_bekliyor' ? 'Proje kurulumu bekliyor' : 'Onay bekliyor'}{' '}
              <button type="button" className="ikincil" disabled={mesgul} onClick={() => onDevam(o.oturumId, false)}>Devam et</button>
            </li>
          ))}
        </ul>
      )}
      {taslaklar.length > 0 && (
        <>
          <h4>Yarım taslaklar</h4>
          <ul aria-label="Yarım taslaklar">
            {taslaklar.map((t, i) => {
              const ad = !kayitModu && t.etiket !== undefined ? t.etiket : `Taslak ${i + 1}`;
              return (
                <li key={t.oturumId}>
                  <strong>{ad}</strong>
                  {' · '}{t.asama === 'hata' ? 'Kayıt kararı bekliyor' : t.eksikSayisi > 0 ? `${t.eksikSayisi} eksik alan` : 'Eksik alan yok'}
                  {' · '}son düzenleme <time dateTime={new Date(t.guncellendi).toISOString()}>{zamanMetni(t.guncellendi)}</time>{' '}
                  <button
                    type="button" className="ikincil" disabled={mesgul} aria-label={`${ad} taslağına devam et`}
                    onClick={() => onDevam(t.oturumId, true)}
                  >
                    Devam et
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
