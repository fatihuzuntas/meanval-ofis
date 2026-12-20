// Finans üstü: veri durumu, dilim sayaç şeridi ve para birimi başına toplam kartları.
import type { FinansGorunumu } from '@ofis/contracts';
import { tarihMetni } from '../../ortak/bicim.js';
import { DILIM_ETIKETLERI, DILIM_SIRASI, ParaToplami, VERI_DURUMU_ETIKETLERI } from '../../ortak/vadeGosterim.js';
import { Ikon } from '../../tasarim/Ikon.js';
import { DurumRozeti, SayacSeridi } from '../../tasarim/Rozet.js';
import { GoreliZaman } from '../../tasarim/zaman.js';
import { DILIM_TONU, VERI_DURUMU_TONU } from './dilimTonu.js';

export function FinansOzeti({ g, simdi }: { g: FinansGorunumu; simdi: number }) {
  const veriYok = g.sonBasariliYenilemeMs === null;
  // Eski veri ve elle yenileme uyarısı tek şeritte; şerit varken durum rozeti tekrar etmez.
  const seritMetinleri = [
    g.eskiVeriEtiketi,
    g.elleYenileGerekli ? 'Arka plan yenilemesi yapılamıyor; verileri elle yenileyin. Arka planda SSH tüneli ya da onay kartı açılmaz.' : null,
  ].filter((m): m is string => m !== null);
  const rozetGoster = seritMetinleri.length === 0 || g.durum === 'guncel';
  return (
    <>
      <div className="sekme-basligi">
        {rozetGoster && <DurumRozeti ton={VERI_DURUMU_TONU[g.durum]} etiket={VERI_DURUMU_ETIKETLERI[g.durum]} />}
        <span className="t-meta">
          {g.sonBasariliYenilemeMs === null ? 'Henüz başarılı yenileme yok' : <>Son başarılı yenileme <GoreliZaman ms={g.sonBasariliYenilemeMs} simdi={simdi} /></>}
          {' · '}İş günü {tarihMetni(g.isGunu)}
        </span>
      </div>
      {/* Veri yokken de tek şerit: host metni varsa o, yoksa varsayılan yönlendirme. */}
      {(seritMetinleri.length > 0 || veriYok) && (
        <p className="t-serit" data-ton="uyari" role="status"><Ikon ad="ucgen" />
          {seritMetinleri.length > 0 ? seritMetinleri.join(' ') : 'Finans verisi henüz alınamadı; yukarıdaki Yenile ile elle yenileyin.'}
        </p>
      )}
      {!veriYok && (
        <>
          <div className="para-sayac">
            <SayacSeridi etiket="Vade dilimleri (tüm kayıtlar)" kalemler={DILIM_SIRASI.map((d) => ({
              ton: DILIM_TONU[d], sayi: g.dilimler[d].taksitAdedi + g.dilimler[d].hizmetAdedi, etiket: DILIM_ETIKETLERI[d],
            }))} />
          </div>
          <div className="t-toplamlar">
            <ParaToplami ad="Tahsilat (tüm kayıtlar)" toplam={g.tahsilatToplami} ton="iyi" />
            <ParaToplami ad="Yenileme (tüm kayıtlar)" toplam={g.yenilemeToplami} ton="surec" />
          </div>
        </>
      )}
    </>
  );
}
