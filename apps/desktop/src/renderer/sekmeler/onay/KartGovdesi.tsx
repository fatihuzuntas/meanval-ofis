// Öneri kartı gövdesi: türe göre kanıt satırları. Bakım kartlarında dönem, tutar ve takvim adımı rozetle.
import { BackendSorusu } from './BackendSorusu.js';
import { FaturaTaslakMetni } from './FaturaTaslakMetni.js';
import { FiyatKartGovdesi } from './FiyatKartlari.js';
import { IslemKartGovdesi } from './IslemKartGovdesi.js';
import { KayitKartGovdesi } from './KayitKartGovdesi.js';
import type { KurBilgisi, OneriKarti } from '@ofis/contracts';
import { tarihMetni } from '../../ortak/bicim.js';
import { kurluTutarMetni } from '../../ortak/kurGosterim.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { BAKIM_IHLAL_ETIKETLERI, TAKVIM_ADIMI_ETIKETLERI, TAKVIM_ADIMI_TONU } from '../musteriler/bakimGosterim.js';

const FIYAT_KAYNAGI = { onceki_yil: 'önceki yıl', satir: 'bakım satırı', elle: 'elle', tarife: 'tarife', yok: 'yok' } as const;

/** 4 günden eski bülten kurunda uyarı rozeti. */
function KurEskiRozeti({ kur }: { kur: KurBilgisi | undefined }) {
  return kur?.eski === true ? <> <DurumRozeti ton="uyari" etiket="Kur eski" kucuk /></> : null;
}

function donemMetni(b: string | null, e: string | null): string | null {
  return b === null || e === null ? null : `${tarihMetni(b)} – ${tarihMetni(e)}`;
}

export function KartGovdesi({ kart }: { kart: OneriKarti }) {
  const v = kart.veri;
  switch (v.tur) {
    case 'ek_is_fiyati':
    case 'katalog_guncelleme':
    case 'teklif_taksidi':
    case 'site_fiyati':
      return <FiyatKartGovdesi veri={v} />;
    case 'kesif_farki':
      return <p>{v.altTur} · {v.oncekiGun ?? v.oncekiDeger ?? '—'} → {v.yeniGun ?? v.yeniDeger ?? '—'}</p>;
    case 'sahiplik_onerisi':
      return <p>{v.alan}: {v.mevcut} → {v.oneri ?? 'Bilinmiyor'} · {v.sinyal}</p>;
    case 'bag_onerisi':
      return <p>{v.bagTuru}: {v.deger} · {v.sinyal}</p>;
    case 'yillik_ucret_ihlali': {
      const d = donemMetni(v.donemBaslangic, v.donemBitis);
      return <p><DurumRozeti ton="hata" etiket={BAKIM_IHLAL_ETIKETLERI[v.kod]} kucuk />{d !== null && ` · Dönem ${d}`}{v.kokOnerisi !== null && ` · Kök önerisi ${tarihMetni(v.kokOnerisi)}`}</p>;
    }
    case 'fiyat':
    case 'yenileme_taslagi': {
      const fiyat = v.tutarKurus === null ? 'Fiyat belirlenecek' : `${kurluTutarMetni(v.tutarKurus, v.paraBirimi, v.kur)} (${FIYAT_KAYNAGI[v.fiyatKaynagi]})`;
      return (
        <>
          <p>
            Dönem {donemMetni(v.donemBaslangic, v.donemBitis)} · {fiyat}{v.tutarKurus !== null && <KurEskiRozeti kur={v.kur} />}
            {v.tur === 'yenileme_taslagi' && <>{' '}<DurumRozeti ton={TAKVIM_ADIMI_TONU[v.adim]} etiket={TAKVIM_ADIMI_ETIKETLERI[v.adim]} kucuk />
              {v.gecikmis && <> <DurumRozeti ton="hata" etiket="Gecikmiş" kucuk /></>}</>}
          </p>
          {v.tarife !== undefined && <BackendSorusu musteriId={kart.musteriId} tarife={v.tarife} satirPara={v.paraBirimi} />}
        </>
      );
    }
    case 'kayit_duzeltme':
      return <KayitKartGovdesi veri={v} />;
    case 'odeme_silme':
    case 'teklif_duzeltme':
    case 'proje_taksidi':
    case 'odeme_odendi':
      return <IslemKartGovdesi veri={v} />;
    case 'fatura_taslagi':
    case 'fatura_kesim':
    case 'fatura_toplu_muaf':
      return <FaturaTaslakMetni veri={v} />;
    case 'tahsilat':
      return <p>Dönem {donemMetni(v.donemBaslangic, v.donemBitis)} · {kurluTutarMetni(v.tutarKurus, v.paraBirimi, v.kur)} · Vade {tarihMetni(v.vade)}<KurEskiRozeti kur={v.kur} /></p>;
  }
}
