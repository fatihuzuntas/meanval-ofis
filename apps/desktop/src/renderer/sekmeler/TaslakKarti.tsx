// Taslak kartı: her alan değer + kaynak + durum ile; eksik başlangıç/ödeme planı için sarı rozet.
import type { IntakeAlanAdi, IntakeTaslagi } from '@ofis/contracts';
import {
  ALAN_ETIKETLERI, ALAN_SIRASI, degerMetni, DURUM_ETIKETLERI, eksikRozetMetni, KAYNAK_ETIKETLERI,
} from './intakeYardimci.js';
import { hizmetUyarisi } from './intakeHizmet.js';

export function TaslakKarti({ taslak, kayitModu }: { taslak: IntakeTaslagi | null; kayitModu: boolean }) {
  if (taslak === null) {
    return (
      <section className="kart" aria-label="Taslak">
        <h3>Taslak</h3>
        <p className="ipucu">Sohbeti başlatın; alanlar burada, kaynaklarıyla birlikte görünür.</p>
      </section>
    );
  }
  const rozet = eksikRozetMetni(taslak);
  const hizmetSorunu = hizmetUyarisi(taslak);
  return (
    <section className="kart" aria-label="Taslak">
      <h3>
        Taslak
        {rozet !== null && <span className="rozet sari" role="status">{rozet}</span>}
        {kayitModu && <span className="rozet gri">Kayıt modu: adlar gizli</span>}
      </h3>
      <dl className="alan-listesi">
        {ALAN_SIRASI.map((ad: IntakeAlanAdi) => {
          const alan = taslak[ad];
          return (
            <div key={ad} className={`alan-satiri durum-${alan.durum}`}>
              <dt>{ALAN_ETIKETLERI[ad]}</dt>
              <dd>
                <span className="deger">{degerMetni(ad, alan)}</span>
                <span className="rozet gri">{DURUM_ETIKETLERI[alan.durum]}</span>
                {alan.durum === 'dolu' && <span className="ipucu">{KAYNAK_ETIKETLERI[alan.kaynak]}</span>}
                {ad === 'yenilenenHizmetler' && hizmetSorunu !== null && <span className="uyari-kutusu" role="note">{hizmetSorunu}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
