import type { ReactNode } from 'react';
import type { HesapGorunumu, SimdiKotasi } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import { SaglayiciLogosu } from '../../ortak/SaglayiciLogosu.js';
import { Gozlem } from '../Ortamlar.js';
import { HESAP_SAGLIGI } from '../SuAn.js';
import './kart.css';
import { KotaPaneli } from './KotaPaneli.js';
import { etkinGorunum } from './kotaMantik.js';

/** Hesap kartının durum bölümü: sağlık, gözlem kaynağı, eşik notu ve kota paneli. */
export function HesapDurumu({ gozlem, yoklama, baslik, kayitModu, baslikAlti, simdi }: {
  gozlem: SimdiKotasi;
  yoklama: HesapGorunumu | undefined;
  baslik: string;
  kayitModu: boolean;
  baslikAlti?: ReactNode;
  simdi: number;
}) {
  const { son, yoklamadan } = etkinGorunum(gozlem, yoklama);
  const saglik = son.gozlemTs === null ? 'bilinmiyor' : son.saglik;
  return <>
    <div className="hesap-baslik">
      <h4 className="ozel-ad hesap-adi"><SaglayiciLogosu saglayici={son.saglayici} /> {baslik} · {son.saglayici}</h4>
      {baslikAlti}
    </div>
    <div className="hesap-bilgi">
    <p>{HESAP_SAGLIGI[saglik]}{son.limitBitis !== null && <> · Limit bitişi {zamanMetni(son.limitBitis)}</>}</p>
    <Gozlem veri={!yoklamadan ? gozlem : {
      source: son.kaynak, observedAt: son.gozlemTs,
      confidence: son.gozlemTs === null ? 'unknown' : 'verified', stale: gozlem.stale && son.gozlemTs === gozlem.observedAt,
    }} />
    {!kayitModu && son.not !== null && <p>{son.not}</p>}
    {son.saglayici === 'claude' && (
      <p>Ofis durdurma eşiği · {!yoklamadan || son.gozlemTs === null || son.haftalik === null ? 'Bilinmiyor'
        : son.ofisDurUstunde ? 'Aşıldı. Genel müdür ve rutinler bekler.' : 'Aşılmadı'}</p>
    )}
    </div>
    <KotaPaneli gorunum={son} simdi={simdi} />
  </>;
}
