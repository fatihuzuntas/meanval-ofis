// Tek yetenek satırı: sağlayıcı sütunları (çalışır / bağlantı gerekli / test edilmedi / kapalı), kanıt düzeyi,
// kaynak ve tarih; eksikse tek cümlelik gerekçe.
import type { YetenekSatiri, YetenekSaglayici } from '@ofis/contracts';
import './yetenek.css';
import { zamanMetni } from '../../ortak/bicim.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import type { Ton } from '../../tasarim/ton.js';
import {
  DURUM_ETIKETLERI, gorevBaslatilabilirMi, hucreGorunenDurum, KANIT_ETIKETLERI, KAYNAK_ETIKETLERI, pasifGerekce, SAGLAYICI_ETIKETLERI,
  satirDurumEtiketi, satirGorunenDurum,
} from './yetenekGosterim.js';

const DURUM_TONLARI = {
  hazir: 'iyi', baglanti_gerekli: 'uyari', bilinmiyor: 'bilinmiyor', kapali: 'durgun', desteklenmiyor: 'hata',
} as const satisfies Readonly<Record<string, Ton>>;

export const SAGLAYICI_SIRASI: readonly YetenekSaglayici[] = ['claude', 'codex', 'agy'];

export function YetenekSatiriGorunumu(
  { satir, onGorevVer }: { satir: YetenekSatiri; onGorevVer: (id: string) => void },
) {
  const durum = satirGorunenDurum(satir);
  const baslatilabilir = gorevBaslatilabilirMi(satir);
  return (
    <tr data-yetenek={satir.id}>
      <th scope="row" className="yetenek-ad">
        <strong>{satir.ad}</strong>
        <div><DurumRozeti ton={DURUM_TONLARI[durum]} etiket={satirDurumEtiketi(satir)} /></div>
        {!baslatilabilir && <div className="ipucu">{pasifGerekce(satir)}</div>}
        {!baslatilabilir && satir.elleDevam !== null && <div className="ipucu">{satir.elleDevam}</div>}
      </th>
      {SAGLAYICI_SIRASI.map((sg) => {
        const h = satir.hucreler.find((x) => x.saglayici === sg);
        if (h === undefined) return <td key={sg} className="ipucu">—</td>;
        const d = hucreGorunenDurum(h);
        return (
          <td key={sg} data-saglayici={sg}>
            <DurumRozeti ton={DURUM_TONLARI[d]} etiket={DURUM_ETIKETLERI[d]} />
            <details className="yetenek-ayrinti">
              <summary aria-label={`${satir.ad} · ${SAGLAYICI_ETIKETLERI[sg]} ayrıntısı`}>Ayrıntı</summary>
              <div className="ipucu">
                {h.kanit !== null ? `Kanıt: ${KANIT_ETIKETLERI[h.kanit]}` : 'Yoklama yok'}
                {h.gozlemZamani !== null ? ` · ${zamanMetni(h.gozlemZamani)}` : ''}
              </div>
              {h.kaynak != null && <div className="ipucu">Kaynak: {KAYNAK_ETIKETLERI[h.kaynak]}</div>}
              {h.tohumKanit !== null && <div className="ipucu">Matris iddiası: {KANIT_ETIKETLERI[h.tohumKanit]} (kanıt değil)</div>}
              <div className="ipucu">{h.gerekce}</div>
            </details>
          </td>
        );
      })}
      <td>{satir.rota.map((r) => r).join(' › ') || '—'}</td>
      <td>
        <button type="button" className="kucuk" aria-label={`${satir.ad} için görev ver`} disabled={!baslatilabilir} onClick={() => onGorevVer(satir.id)}>Görev ver</button>
      </td>
    </tr>
  );
}
