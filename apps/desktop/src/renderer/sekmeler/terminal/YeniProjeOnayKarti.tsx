// Yeni proje onay kartı: YapilandirmaOnayi ile aynı `.kserit` şerit/kart düzeni.
// Kimlik, ad, kurum, klasör yolu (doluysa uyarı) ve ofis.yaml farkını gösterir; onay/kişisel/ret kararları buradan gider.
import type { ProjeYeniOnerSonucu, TerminalSecimSonucu } from '@ofis/contracts';
import '../../ortak/serit.css';
import { Ikon } from '../../tasarim/Ikon.js';

export interface YeniProjeOnayKartiOzellikleri {
  onizleme: ProjeYeniOnerSonucu;
  mesgul: boolean;
  kayitModu: boolean;
  onOnayla: () => void;
  onKisiselAc: () => void;
  onReddet: () => void;
}

export function YeniProjeOnayKarti({
  onizleme, mesgul, kayitModu, onOnayla, onKisiselAc, onReddet,
}: YeniProjeOnayKartiOzellikleri) {
  return (
    <section className="kserit trm-yeni-kart" role="region" aria-label="Yeni proje onayı">
      <div className="kserit-satir">
        <Ikon ad="ucgen" />
        <h3>Yeni proje onayı bekliyor</h3>
        <span className="rozet sari">ofis.yaml</span>
        {onizleme.klasorBosDegil && <span className="rozet sari">Klasör var, içine açılacak</span>}
        <span className="kserit-eylem">
          <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={onReddet}>Reddet</button>
          <button type="button" className="ikincil kucuk" disabled={mesgul || kayitModu} onClick={onKisiselAc}>
            Kişisel konu olarak aç
          </button>
          <button type="button" className="kucuk birincil" disabled={mesgul || kayitModu} onClick={onOnayla}>
            Onayla ve oluştur
          </button>
        </span>
      </div>
      <details className="kserit-ayrinti" open>
        <summary>Önizleme ve ofis.yaml farkı</summary>
        <ul>
          <li>
            Kimlik: <code>{onizleme.id}</code> · Ad: <strong>{onizleme.ad}</strong> · Kurum: <code>{onizleme.kurum}</code>
          </li>
          <li>
            Klasör: <code>{onizleme.klasorYolu}</code>
            {onizleme.klasorBosDegil && ' — Klasör var, içine açılacak'}
          </li>
        </ul>
        <pre className="trm-yaml-fark">{onizleme.ofisYamlFarki}</pre>
      </details>
    </section>
  );
}

type YeniProjeHedefi = Extract<TerminalSecimSonucu['hedef'], { tur: 'yeni_proje' }>;

/** GorevKime için: onizleme yoksa "Yeni proje: <ad> · <klasör>" eylemleri, varsa onay kartı. */
export function YeniProjeAkisi({ hedef, onizleme, mesgul, kayitModu, onOner, onKisiselAc, onOnayla, onReddet }: {
  hedef: YeniProjeHedefi;
  onizleme: ProjeYeniOnerSonucu | null;
  mesgul: boolean;
  kayitModu: boolean;
  onOner: () => void;
  onKisiselAc: () => void;
  onOnayla: () => void;
  onReddet: () => void;
}) {
  if (onizleme !== null) {
    return <YeniProjeOnayKarti onizleme={onizleme} mesgul={mesgul} kayitModu={kayitModu}
      onOnayla={onOnayla} onKisiselAc={onKisiselAc} onReddet={onReddet} />;
  }
  return (
    <div className="trm-yeni-eylem">
      <p className="trm-cip-hedef">
        Yeni proje: {hedef.ad} · {hedef.klasorYolu}
        {hedef.klasorBosDegil && <span className="rozet sari trm-ozel">Klasör var, içine açılacak</span>}
      </p>
      <div className="satir-dugmeler">
        <button type="button" className="kucuk birincil" disabled={mesgul || kayitModu} onClick={onOner}>Projeyi oluştur ve aç</button>
        <button type="button" className="ikincil kucuk" disabled={mesgul || kayitModu} onClick={onKisiselAc}>Kişisel konu olarak aç</button>
      </div>
    </div>
  );
}
