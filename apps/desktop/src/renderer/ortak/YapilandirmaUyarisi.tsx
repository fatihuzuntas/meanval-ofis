// Geçersiz ofis.yaml uyarısı: host son geçerli yapılandırmayı korurken arayüz sessiz kalmaz.
// Kayıt modunda yalnız satır numaraları görünür; alan yolu ve mesaj ad taşıyabilir.

import { Ikon } from '../tasarim/Ikon.js';
import './serit.css';

export interface YapilandirmaDosyaHatasi {
  satir: number | null;
  yol: string;
  mesaj: string;
}

const GOSTERIM_SINIRI = 5;

function alanMetni(yol: string): string {
  return yol === '$' ? 'dosyanın tamamı' : yol.split('.').join(' › ');
}

export function YapilandirmaUyarisi({ durum, hatalar, kayitModu }: {
  durum: string;
  hatalar: readonly YapilandirmaDosyaHatasi[];
  kayitModu: boolean;
}) {
  const korundu = durum === 'gecersiz_son_korundu';
  const gosterilen = hatalar.slice(0, GOSTERIM_SINIRI);
  return (
    <section className="kserit" data-ton="hata" role="alert" aria-label="Yapılandırma dosyası hatası">
      <div className="kserit-satir">
        <Ikon ad="ucgen" />
        <h3>ofis.yaml geçersiz</h3>
        <span className="rozet kirmizi">{hatalar.length} hata</span>
        <span className="kserit-metin">
          {korundu
            ? 'Son geçerli yapılandırma kullanılmaya devam ediyor; dosyadaki değişiklikler uygulanmadı. Dosyayı düzeltip kaydedin.'
            : 'Yapılandırma yüklenemedi. Dosyayı düzeltip kaydedin.'}
        </span>
      </div>
      {gosterilen.length > 0 && (
        <details className="kserit-ayrinti" open>
          <summary>Hataları göster</summary>
          <ul aria-label="ofis.yaml hataları">
            {gosterilen.map((h, i) => (
              <li key={`${h.yol}-${i}`}>
                {h.satir === null ? 'Satır bilinmiyor' : `Satır ${h.satir}`}
                {!kayitModu && <>, alan: {alanMetni(h.yol)}. {h.mesaj}</>}
              </li>
            ))}
          </ul>
          {hatalar.length > GOSTERIM_SINIRI && <p className="ipucu">Ve {hatalar.length - GOSTERIM_SINIRI} hata daha.</p>}
        </details>
      )}
    </section>
  );
}
