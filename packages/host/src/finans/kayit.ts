// `finans.yenile` ve `vade.liste` RPC kaydı (plan §20.5, v4 §26.6, §27.2, §28.4).
// Kayıt modu açıkken müşteri adları ve tutarlar gizlenir, kişisel kalemler çıkarılır.
import {
  finansSunumu,
  FinansYenileParamsSemasi,
  FinansYenileSonucuSemasi,
  VadeListeParamsSemasi,
  VadeListeSonucuSemasi,
  type OdemeYonu,
  type SonucSozlesmesi,
  type VadeKalemi,
  type VadeListeSonucu,
} from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { birlestir, type FaturaBagi, type KasaFaturaKaydi } from '../vade/birlestir.js';
import { finansKayitGorunumu, vadeKayitGorunumu } from './kayitGorunumu.js';
import type { FinansServisi } from './zamanlayici.js';

// Yapı bilen sunum: genel sunum() `kurum: 'meanval'` sabitini takma ada çevirip şemayı düşürüyordu.
const FINANS_SONUCU: SonucSozlesmesi = { sema: FinansYenileSonucuSemasi, adIcermez: false, sunum: finansSunumu };
const VADE_SONUCU: SonucSozlesmesi = { sema: VadeListeSonucuSemasi, adIcermez: false };

export interface VadeKasaKaynaklari {
  faturalar(): readonly KasaFaturaKaydi[];
  baglar?(): readonly FaturaBagi[];
}

export interface FinansRpcSecenekleri {
  finansServisi: FinansServisi;
  /** M1b kasa `bill` kaynağı; M1a'da verilmez (yalnız finans snapshot'ı kullanılır). */
  kasaKaynak?: VadeKasaKaynaklari;
  /** Müşteri yansımasından hizmet kaleminin ödeme yönü; kayıt görünümünde alan düşer. */
  odemeYonu?: (hizmetId: string) => OdemeYonu | undefined;
  saat?: () => number;
}

function yonEkle(kalemler: readonly VadeKalemi[], yon: FinansRpcSecenekleri['odemeYonu']): VadeKalemi[] {
  if (yon === undefined) return [...kalemler];
  return kalemler.map((k) => {
    const odemeYonu = k.kaynak === 'customer_service' ? yon(k.kaynakId) : undefined;
    return odemeYonu === undefined ? k : { ...k, odemeYonu };
  });
}

export function finansMetotlariKaydet(sunucu: IpcSunucusu, sec: FinansRpcSecenekleri): void {
  const saat = sec.saat ?? Date.now;

  sunucu.metotKaydet(
    'finans.yenile',
    async (params) => {
      const p = FinansYenileParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      const { acik, rev } = sunucu.kayitModu.anlik();
      const gorunum = p.data?.elle === false
        ? sec.finansServisi.gorunumAl() : await sec.finansServisi.yenile({ elle: true });
      return acik || sunucu.kayitModu.acik || rev !== sunucu.kayitModu.rev ? finansKayitGorunumu(gorunum) : gorunum;
    },
    { roller: ['ui'], sonuc: FINANS_SONUCU },
  );

  sunucu.metotKaydet(
    'vade.liste',
    (params) => {
      const p = VadeListeParamsSemasi.safeParse(params ?? {});
      if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
      const acikBas = sunucu.kayitModu.acik;
      const finans = sec.finansServisi.gorunumAl();
      const finansGecerli = p.data?.kurum === undefined || p.data.kurum === finans.kurum;
      const birlesik = birlestir({
        finans,
        ...(sec.kasaKaynak ? { faturalar: sec.kasaKaynak.faturalar() } : {}),
        ...(sec.kasaKaynak?.baglar ? { baglar: sec.kasaKaynak.baglar() } : {}),
        simdiMs: saat(),
        ...(p.data?.kurum !== undefined ? { kurumSuzgeci: p.data.kurum } : {}),
        ...(p.data?.dilim !== undefined ? { dilimSuzgeci: p.data.dilim } : {}),
      });
      const sonuc: VadeListeSonucu = {
        isGunu: birlesik.isGunu,
        durum: finansGecerli ? finans.durum : 'guncel',
        eskiVeriEtiketi: finansGecerli ? finans.eskiVeriEtiketi : null,
        kalemler: acikBas ? birlesik.kalemler : yonEkle(birlesik.kalemler, sec.odemeYonu),
        toplamlar: birlesik.toplamlar,
        ipuclari: birlesik.ipuclari,
      };
      return acikBas || sunucu.kayitModu.acik ? vadeKayitGorunumu(sonuc) : sonuc;
    },
    { roller: ['ui'], sonuc: VADE_SONUCU },
  );
}
