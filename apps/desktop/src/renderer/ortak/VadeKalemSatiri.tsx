// Vade takviminin tek satırı ve ilişkili grup kartı (v4 §27.2 kabul 2: tek kartta iki tarih).
import { vadeTuruEtiketi, type BakimHizmetAdimi, type OdemeYonu, type VadeKalemi } from '@ofis/contracts';
import { kalanGunMetni, paraMetni, tarihMetni } from './bicim.js';
import { vurguRef } from '../tasarim/vurgu.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import type { Ton } from '../tasarim/ton.js';
import { alanAdiEki, BagRozeti, DilimRozeti } from './vadeGosterim.js';
import { TAKVIM_ADIMI_ETIKETLERI, TAKVIM_ADIMI_TONU } from '../sekmeler/musteriler/bakimGosterim.js';
import { grupBagDurumu, grupBasligi } from './vadeGruplari.js';

const YON_ETIKETLERI = { tahsil: 'Tahsil', yenile: 'Yenile', ode: 'Öde' } as const;
const YON_TONLARI: Readonly<Record<VadeKalemi['yon'], Ton>> = { tahsil: 'iyi', yenile: 'surec', ode: 'uyari' };
const ODEME_YONU_ETIKETLERI: Readonly<Record<OdemeYonu, string>> = {
  tahsil_et: 'Tahsil et',
  musteri_oder: 'Müşteri öder',
};
const ODEME_YONU_TONLARI: Readonly<Record<OdemeYonu, Ton>> = {
  tahsil_et: 'iyi',
  musteri_oder: 'durgun',
};

export interface KalemEylemleri {
  gizle: boolean;
  mesgul: boolean;
  baglananId: string | null;
  kurumAd(kurum: string): string;
  kurumRenk(kurum: string): string | null;
  /** Bakım takvim adımı (hizmetId ile eşlenir); yoksa ya da kayıt modunda null/undefined. */
  bakimAdimi?(k: VadeKalemi): BakimHizmetAdimi | null;
  onOdendi(k: VadeKalemi): void;
  onBagla(k: VadeKalemi): void;
}

export function KalemSatiri({ k, e, bagGoster = false }: { k: VadeKalemi; e: KalemEylemleri; bagGoster?: boolean }) {
  const { gizle, mesgul, baglananId } = e;
  // Kişisel sınıflı kalem kayıt modunda host'tan zaten süzülür; burada ikinci savunma.
  const gizli = gizle && k.sinif !== 'is';
  const ad = k.etiket ?? vadeTuruEtiketi(k.kaynak, k.tur);
  const ek = alanAdiEki(ad, k.alanAdi);
  const bakim = gizle ? null : e.bakimAdimi?.(k) ?? null;
  return (
    <tr>
      <td>
        <DurumRozeti ton={YON_TONLARI[k.yon]} etiket={YON_ETIKETLERI[k.yon]} kucuk />
        {!gizle && k.odemeYonu !== undefined && (
          <>{' '}<DurumRozeti ton={ODEME_YONU_TONLARI[k.odemeYonu]} etiket={ODEME_YONU_ETIKETLERI[k.odemeYonu]} kucuk /></>
        )}
      </td>
      <td>
        {gizli ? 'Gizli' : ad}{!gizli && ek !== null && <span className="ipucu"> · {ek}</span>}
        {!gizli && bakim?.kalemTuru === 'bakim' && <span className="ipucu"> · Bakım · dönem bitişi {tarihMetni(bakim.donemBitis)}</span>}
        {!gizli && bakim?.adim != null && <> <DurumRozeti ton={TAKVIM_ADIMI_TONU[bakim.adim]} etiket={TAKVIM_ADIMI_ETIKETLERI[bakim.adim]} kucuk /></>}
        {bagGoster && k.bagDurumu !== undefined && <> <BagRozeti durum={k.bagDurumu} /></>}
      </td>
      <td className="sayi"><span className="tek-satir">{gizli || k.tutar === undefined ? '—' : paraMetni(k.tutar.kurus, k.tutar.paraBirimi)}</span></td>
      <td>
        <span className="tek-satir">{k.vade === null ? 'Tarih eksik' : tarihMetni(k.vade)}</span>{' '}
        <span className="ipucu tek-satir">{kalanGunMetni(k.kalanGun)}</span>
      </td>
      <td><DilimRozeti dilim={k.dilim} /></td>
      <td>
        {!gizli && <span className="t-nokta-vurgu" ref={vurguRef(e.kurumRenk(k.kurum))} aria-hidden="true" />}
        {e.kurumAd(k.kurum)}{!gizli && k.uyari !== undefined && <div className="t-serit" data-ton="uyari">{k.uyari}</div>}
      </td>
      {!gizle && (
        <td>
          {!gizli && k.kaynak === 'bill' && (
            <div className="satir-dugmeler">
              {k.vade !== null && (
                <button type="button" className="ikincil kucuk" disabled={mesgul} aria-label={`Ödendi · ${ad}`}
                  onClick={() => e.onOdendi(k)}>
                  Ödendi
                </button>
              )}
              <button type="button" className="ikincil kucuk" disabled={mesgul}
                aria-expanded={baglananId === k.kaynakId} aria-label={`Showcase bağı · ${ad}`}
                onClick={() => e.onBagla(k)}>
                Showcase bağı
              </button>
            </div>
          )}
        </td>
      )}
    </tr>
  );
}

function satirAnahtari(k: VadeKalemi): string {
  return `${k.kaynak}-${k.kaynakId}-${k.vade ?? ''}`;
}

export function KalemSatirlari({ kalemler, e }: { kalemler: readonly VadeKalemi[]; e: KalemEylemleri }) {
  return <tbody>{kalemler.map((k) => <KalemSatiri key={satirAnahtari(k)} k={k} e={e} />)}</tbody>;
}

/** Aynı işe ait kalemler tek kart: her kalem kendi yönü, tarihi ve para birimiyle ayrı satırdadır. */
export function VadeGrubuKarti({ kalemler, sira, sutun, e }: {
  kalemler: readonly VadeKalemi[]; sira: number; sutun: number; e: KalemEylemleri;
}) {
  const baslik = grupBasligi(kalemler, sira, e.gizle);
  const durum = grupBagDurumu(kalemler);
  const tarihler = kalemler.flatMap((k) => (k.vade === null ? [] : [tarihMetni(k.vade)]));
  return (
    <tbody className="vade-grubu" aria-label={`İlişkili vadeler · ${baslik}`}>
      <tr className="vade-grubu-basligi">
        <th scope="rowgroup" colSpan={sutun}>
          <span>{baslik}</span>
          {durum !== null && <> <BagRozeti durum={durum} /></>}
          <span className="ipucu"> · {kalemler.length} kalem{tarihler.length > 0 && ` · ${tarihler.join(' → ')}`}</span>
        </th>
      </tr>
      {kalemler.map((k) => <KalemSatiri key={satirAnahtari(k)} k={k} e={e} bagGoster={durum === 'karma'} />)}
    </tbody>
  );
}
