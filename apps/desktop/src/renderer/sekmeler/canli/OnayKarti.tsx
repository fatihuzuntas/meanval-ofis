// Dış eylem onay kartı (plan §7.3): tek tıkla İzin ver / Reddet; metin ve komut düzenletilmez.
// Kayıt modunda içerik görünmediği için "İzin ver" kapalıdır; Reddet her zaman açık.
import { useState } from 'react';
import { OnayCozSonucuSemasi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { zamanMetni } from '../../ortak/bicim.js';
import { ONAY_TUR_ETIKETLERI, type BekleyenOnay } from './canliDurum.js';

export function OnayKarti({ onay }: { onay: BekleyenOnay }) {
  const { istemci, kayitModu } = useOfis();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);

  async function coz(izin: boolean) {
    if (mesgul) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('onay.coz', { onayId: onay.onayId, izin }, OnayCozSonucuSemasi);
    setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s));
  }

  return (
    <li className="kart onay-karti" aria-label="Onay bekliyor">
      <h3>
        <span className="rozet sari">Onay bekliyor</span>
        {ONAY_TUR_ETIKETLERI[onay.tur] ?? onay.tur}
        <span className="ipucu">{zamanMetni(onay.ts)}</span>
      </h3>
      {kayitModu || onay.ozet === ''
        ? <p className="ipucu">Kayıt modunda eylem içeriği gizli; yalnız reddedebilirsin.</p>
        : <pre className="onay-ozet">{onay.ozet}</pre>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      <div className="satir-dugmeler">
        <button type="button" disabled={mesgul || kayitModu} onClick={() => void coz(true)}>İzin ver</button>
        <button type="button" className="ikincil" disabled={mesgul} onClick={() => void coz(false)}>Reddet</button>
      </div>
    </li>
  );
}
