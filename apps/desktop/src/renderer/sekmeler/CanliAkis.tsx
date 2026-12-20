// Canlı akış: en üstte telefondan çalıştırma, bekleyen onay ve eylem kartları, altında olay akışı (plan §13).
import { useCallback, useMemo, useState } from 'react';
import type { EylemSonucu } from '@ofis/contracts';
import { useOfis, useOlaySurumu } from '../durum/baglam.js';
import { BosDurum } from '../tasarim/Durum.js';
import { zamanMetni } from '../ortak/bicim.js';
import { acikEylemler, akisSatirlari, bekleyenOnaylar, type AcikEylem } from './canli/canliDurum.js';
import { EylemKarti } from './canli/EylemKarti.js';
import { OnayKarti } from './canli/OnayKarti.js';
import { UzaktanIstekler } from './canli/UzaktanIstekler.js';

export { bekleyenKartSayisi } from './canli/rozetSayaci.js';

export function CanliAkis() {
  const { olaylar, kayitModu } = useOfis();
  const surum = useOlaySurumu(olaylar);
  const onaylar = useMemo(() => bekleyenOnaylar(olaylar.olaylar, olaylar.uzlastirma), [olaylar, surum]);
  const eylemler = useMemo(() => acikEylemler(olaylar.olaylar, olaylar.uzlastirma), [olaylar, surum]);
  const satirlar = useMemo(() => akisSatirlari(olaylar.olaylar), [olaylar, surum]);
  // Yürütme sonucu (çıktı) olay kartı kapatsa da ekranda kalır; sonuç yalnız bu oturumda tutulur.
  const [sonuclar, setSonuclar] = useState<ReadonlyMap<string, { eylem: AcikEylem; sonuc: EylemSonucu }>>(new Map());
  const sonucYaz = useCallback((eylem: AcikEylem, sonuc: EylemSonucu) => {
    setSonuclar((o) => new Map(o).set(eylem.eylemId, { eylem, sonuc }));
  }, []);
  const gorunenEylemler = useMemo(() => {
    const acik = new Set(eylemler.map((e) => e.eylemId));
    return [...eylemler, ...[...sonuclar.values()].filter((x) => !acik.has(x.eylem.eylemId)).map((x) => x.eylem)];
  }, [eylemler, sonuclar]);
  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi"><h2>Canlı akış</h2></div>
      <UzaktanIstekler />
      {onaylar.length + gorunenEylemler.length > 0 && (
        <ul className="kart-listesi bekleyen-kartlar" aria-label="Bekleyen kartlar">
          {onaylar.map((o) => <OnayKarti key={o.onayId} onay={o} />)}
          {gorunenEylemler.map((e) => <EylemKarti key={e.eylemId} eylem={e} sonuc={sonuclar.get(e.eylemId)?.sonuc ?? null} onSonuc={sonucYaz} />)}
        </ul>
      )}
      <h3>Olay akışı</h3>
      {satirlar.length === 0 ? <BosDurum ikon="mesaj" metin="Henüz olay yok." /> : (
        <ul className="olay-akisi" aria-label="Olay akışı">
          {satirlar.map((s) => (
            <li key={s.id}>
              <span className="ipucu">{zamanMetni(s.ts)}</span>{' '}
              <span className="rozet">{s.tur}</span>{' '}
              {kayitModu && s.adsiz !== undefined ? <span>{s.adsiz}</span>
                : s.govde && kayitModu ? <span className="ipucu">içerik gizli</span> : <span>{s.metin}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
