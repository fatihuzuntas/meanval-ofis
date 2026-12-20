// Finans ve Vadeler sekmelerinin ortak parçaları: dilim etiketleri, süzgeç şeridi, para toplamı, rozetler.
import type { ParaBirimiToplamlari, VadeDilimi } from '@ofis/contracts';
import { DILIM_TONU } from '../sekmeler/finans/dilimTonu.js';
import { Ikon, TON_IKONU } from '../tasarim/Ikon.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import type { Ton } from '../tasarim/ton.js';
import { vurguRef } from '../tasarim/vurgu.js';
import { paraMetni } from './bicim.js';

export const DILIM_ETIKETLERI: Readonly<Record<VadeDilimi, string>> = {
  gecikmis: 'Gecikmiş',
  bugun: 'Bugün',
  gun_1_7: '1–7 gün',
  gun_8_30: '8–30 gün',
  ileri: 'İleri',
  tarih_eksik: 'Tarih eksik',
};

export const DILIM_SIRASI: readonly VadeDilimi[] = ['gecikmis', 'bugun', 'gun_1_7', 'gun_8_30', 'ileri', 'tarih_eksik'];

export function DilimRozeti({ dilim }: { dilim: VadeDilimi }) {
  return <DurumRozeti ton={DILIM_TONU[dilim]} etiket={DILIM_ETIKETLERI[dilim]} kucuk />;
}

/** Dilim sayaç şeridi aynı zamanda süzgeçtir: düğme basılıysa o dilim, yeniden basınca hepsi. */
export function DilimSuzgeci({ sayilar, secili, sec }: {
  sayilar: Readonly<Record<VadeDilimi, number>>; secili: VadeDilimi | 'hepsi'; sec(d: VadeDilimi | 'hepsi'): void;
}) {
  return (
    <ul className="t-sayaclar para-segment" aria-label="Dilim süzgeci">
      {DILIM_SIRASI.map((d) => {
        const ton = DILIM_TONU[d];
        return (
          <li key={d} className="t-sayac t-sayac-dugme" data-ton={ton} data-sifir={String(sayilar[d] === 0)} data-secili={String(secili === d)}>
            <button type="button" aria-pressed={secili === d} onClick={() => sec(secili === d ? 'hepsi' : d)}>
              <Ikon ad={TON_IKONU[ton]} boyut={16} />
              <strong className="t-sayac-sayi">{sayilar[d]}</strong>
              <span className="t-sayac-etiket">{DILIM_ETIKETLERI[d]}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** TRY/USD/EUR ayrı gösterilir; kur tahmini ve çevirme yoktur (plan §20.5). */
export function ParaToplami({ toplam, ad, ton = 'durgun' }: { toplam: ParaBirimiToplamlari; ad: string; ton?: Ton }) {
  const kalemler = (['TRY', 'USD', 'EUR'] as const).filter((p) => toplam[p].adet > 0 || toplam[p].toplamKurus !== 0);
  return (
    <div className="t-kart para-metrik" data-vurgu="" ref={vurguRef(`var(--t-${ton}-dolu)`)}>
      <h4 className="t-kart-baslik">{ad}</h4>
      {kalemler.length === 0 ? <p className="t-tutar">{paraMetni(0, 'TRY')}</p> : (
        <ul className="t-tutarlar">{kalemler.map((p) => (
          <li key={p}><span className="t-tutar">{paraMetni(toplam[p].toplamKurus, p)}</span> <span className="t-meta">({toplam[p].adet} kalem)</span></li>
        ))}</ul>
      )}
      {toplam.eksikTutarAdedi > 0 && <p className="t-meta">{toplam.eksikTutarAdedi} kalemin tutarı yok</p>}
      {(toplam.digerParaAdedi ?? 0) > 0 && <p className="t-meta">{toplam.digerParaAdedi} kalem başka para biriminde</p>}
    </div>
  );
}

export const VERI_DURUMU_ETIKETLERI = { guncel: 'Güncel', eski: 'Eski veri', erisim_yok: 'Erişim yok' } as const;

/** Host'un grup bağı durumu; "karma" grubun bazı bağları onaylı, bazıları öneri demektir. */
export type GrupBagDurumu = 'onayli' | 'oneri' | 'karma';

const BAG_ETIKETLERI: Readonly<Record<GrupBagDurumu, string>> = {
  onayli: 'Onaylı bağ', oneri: 'Önerilen bağ', karma: 'Kısmen onaylı',
};
const BAG_TONLARI: Readonly<Record<GrupBagDurumu, Ton>> = { onayli: 'iyi', oneri: 'uyari', karma: 'uyari' };

export function BagRozeti({ durum }: { durum: GrupBagDurumu }) {
  return <DurumRozeti ton={BAG_TONLARI[durum]} etiket={BAG_ETIKETLERI[durum]} kucuk />;
}

function alanAdiAnahtari(s: string): string {
  return s.trim().toLocaleLowerCase('tr').replace(/^www\./, '').replace(/\.$/, '');
}

/**
 * Etiketin yanına yazılacak alan adı; etiket ya da etiketin " · " parçalarından biri (host'un "Müşteri · hizmet"
 * biçimi) alan adıyla aynıysa tekrar etmez (canlı 5 bulgu 8, canlı 6 madde 8).
 */
export function alanAdiEki(etiket: string, alanAdi: string | null | undefined): string | null {
  if (alanAdi === null || alanAdi === undefined || alanAdi.trim() === '') return null;
  const anahtar = alanAdiAnahtari(alanAdi);
  const parcalar = [etiket, ...etiket.split(' · ')];
  return parcalar.some((p) => alanAdiAnahtari(p) === anahtar) ? null : alanAdi;
}
