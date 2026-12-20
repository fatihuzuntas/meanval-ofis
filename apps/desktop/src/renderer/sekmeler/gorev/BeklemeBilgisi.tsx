// Kuyrukta/limitte bekleyen görevin nedeni, sırası ve atanmış hesabı (öneri 6). Kaynak host zamanlayıcısının son
// kararıdır (`gorev.liste` + `gorevId`): salt okuma, kota yoklaması ya da hesap değişimi başlatmaz. Kart, kararı
// değiştirebilecek olay (adım/görev/hesap durumu) gelince tazelenir.
import { GorevListeSonucuSemasi } from '@ofis/contracts';
import { useOfis, useOlaySurumu, useVeri } from '../../durum/baglam.js';
import { beklemedeMi, beklemeGorunumu, kuyrukImleci } from './beklemeGosterim.js';
import type { GorevKaydi } from './gorevDurumu.js';

export function BeklemeBilgisi({ g }: { g: GorevKaydi }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  useOlaySurumu(olaylar);
  const etkin = beklemedeMi(g);
  const imlec = kuyrukImleci(olaylar.olaylar);
  const { veri } = useVeri(
    () => istemci.cagir('gorev.liste', { gorevId: g.gorevId }, GorevListeSonucuSemasi),
    `${g.gorevId}:${imlec}`, etkin,
  );
  if (!etkin) return null;
  const b = veri?.gorevler.find((x) => x.gorevId === g.gorevId)?.bekleme ?? null;
  if (b === null) return null;
  const son = g.adimlar.at(-1);
  const v = beklemeGorunumu(b, kayitModu, son?.durum === 'limit' && son.limitBitis !== null, son?.durum === 'limit');
  return (
    <section className="bekleme-bilgisi" aria-label="Bekleme nedeni" data-bekleme={b.tur ?? (son?.durum === 'limit' ? 'limitli' : 'bilinmiyor')}>
      <p className="uyari-kutusu"><strong>{v.baslik}</strong> <span className="ipucu">{v.aciklama}</span></p>
      <dl className="alan-listesi">
        {v.satirlar.map((s) => (
          <div key={s.etiket} className="alan-satiri"><dt>{s.etiket}</dt><dd>{s.deger}</dd></div>
        ))}
      </dl>
    </section>
  );
}
