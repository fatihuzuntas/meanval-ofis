import type { IpucuKurali, IpucuYanitlaParams, YasamEtkinlikKaynagi, YasamIpucu } from '@ofis/contracts';
import { DURUM_ADLARI } from './pano.js';

const SORULAR: Record<IpucuKurali, string> = {
  salona: 'Etkinlik azaldı. Salona gönderilsin mi?',
  arsive: 'Uzun süredir etkinlik yok. Arşivlensin mi?',
  cagir: 'Yeni commit var. Proje geri çağrılsın mı?',
  gecici_bitti: 'Geçici iş tamamlandı mı?',
};

const KAYNAK: Record<YasamEtkinlikKaynagi, string> = {
  commit: 'commit', push: 'push', gorev: 'görev', defter: 'defter', deploy: 'dağıtım',
};

export function IpucuKarti({ ipucu, ad, pasif, yanitla }: {
  ipucu: YasamIpucu; ad: string; pasif: boolean; yanitla(p: IpucuYanitlaParams): void;
}) {
  // Eski host kanıt göndermeyebilir.
  const kanit = ipucu.kanit;
  return (
    <li className="kart pano-oneri">
      <div className="pano-oneri-ust">
        <strong>{ad}</strong>
        {kanit !== undefined && kanit.gun !== null && <span className="ipucu">
          Son etkinlik: {kanit.gun === 0 ? 'bugün' : `${kanit.gun} gün önce`}
          {kanit.kaynak !== null && ` (${KAYNAK[kanit.kaynak]})`}
        </span>}
      </div>
      <p>{SORULAR[ipucu.kural]}</p>
      {kanit?.canli === true && <p className="ipucu">Coolify'da çalışıyor</p>}
      {!pasif && <div className="pano-oneri-eylem">
        {ipucu.hedefler.map((durum, i) => (
          <button key={durum} type="button" className={i === 0 ? 'kucuk birincil' : 'kucuk ikincil'}
            onClick={() => yanitla({ ipucuId: ipucu.id, yanit: 'kabul', durum })}>
            {ipucu.hedefler.length === 1 ? 'Kabul' : DURUM_ADLARI[durum]}
          </button>
        ))}
        <button type="button" className="kucuk ikincil"
          onClick={() => yanitla({ ipucuId: ipucu.id, yanit: 'ertele' })}>Şimdi değil</button>
        <button type="button" className="kucuk ikincil pano-oneri-sorma"
          onClick={() => yanitla({ ipucuId: ipucu.id, yanit: 'sorma' })}>Bir daha sorma</button>
      </div>}
    </li>
  );
}
