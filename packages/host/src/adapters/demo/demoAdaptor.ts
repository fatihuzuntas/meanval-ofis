// Demo adaptörü (plan §6.6): sahte, 0 token, süreç başlatmaz. Sözleşmenin ilk uygulamasıdır;
// aynı normalizer hattından geçtiği için ortak katmanın testini de besler.
import type { HesapDurumu, KosuOlayi, KosuSonucu, KosuTanimi, TasiyiciYetenekleri } from '@ofis/contracts';
import { Normalizer } from '../ortak/normalizer.js';
import type { Adaptor, KosuTutamaci } from '../ortak/sozlesme.js';
import { VARSAYILAN_SENARYO, type DemoSatiri } from './senaryo.js';

export type DemoHizi = 1 | 8;

export interface DemoSecenekleri {
  senaryo?: readonly DemoSatiri[];
  hiz?: DemoHizi;
  simdi?: () => number;
}

/** İptal edilebilir bekleme; tamamlandıysa true, iptalse false. */
function uyku(ms: number, sinyal: AbortSignal): Promise<boolean> {
  if (sinyal.aborted) return Promise.resolve(false);
  return new Promise(coz => {
    const zamanlayici = setTimeout(() => {
      sinyal.removeEventListener('abort', iptal);
      coz(true);
    }, Math.max(0, ms));
    function iptal(): void {
      clearTimeout(zamanlayici);
      coz(false);
    }
    sinyal.addEventListener('abort', iptal, { once: true });
  });
}

export class DemoAdaptor implements Adaptor {
  readonly id = 'demo' as const;
  // Hepsi sahte; resume, kota ve sandbox yok (plan §6.1 tablosu).
  readonly yetenekler: TasiyiciYetenekleri = {
    kosuIciOnay: true, aracOlaylari: true, resume: false, usage: true, kotaYuzdesi: false, osSandbox: false,
  };
  private readonly senaryo: readonly DemoSatiri[];
  private readonly hiz: DemoHizi;
  private readonly simdi: (() => number) | undefined;

  constructor(secenek: DemoSecenekleri = {}) {
    this.senaryo = secenek.senaryo ?? VARSAYILAN_SENARYO;
    this.hiz = secenek.hiz ?? 1;
    this.simdi = secenek.simdi;
  }

  yokla(hesapId: string): Promise<HesapDurumu> {
    return Promise.resolve({ hesapId, durum: 'hazir', not: 'demo' });
  }

  baslat(t: KosuTanimi, yay: (o: KosuOlayi) => void): KosuTutamaci {
    const normalizer = new Normalizer({
      provider: 'demo', accountId: t.hesapId, runId: t.runId, ...(this.simdi ? { simdi: this.simdi } : {}),
    });
    const durdur = new AbortController();
    const bekleyenler = new Map<string, (izin: boolean) => void>();
    const senaryo = this.senaryo;
    const hiz = this.hiz;

    const oynat = async (): Promise<KosuSonucu> => {
      let rapor = '';
      let kullanim: KosuSonucu['kullanim'];
      let hata: string | undefined;
      let onceki = 0;
      for (const satir of senaryo) {
        if (!(await uyku((satir.tMs - onceki) / hiz, durdur.signal))) return iptalSonucu(rapor);
        onceki = satir.tMs;
        // Fixture'daki `permission_resolved` satırlarını biz üretiriz; çift olmasın.
        if (satir.olay.type === 'permission_resolved') continue;
        const olay = normalizer.normalle(satir.olay);
        yay(olay);
        switch (olay.type) {
          case 'done': rapor = olay.rapor; break;
          case 'error': hata = olay.mesaj; break;
          case 'usage':
            kullanim = { in: olay.in, out: olay.out, ...(olay.cache === undefined ? {} : { cache: olay.cache }), ...(olay.costUsd === undefined ? {} : { costUsd: olay.costUsd }) };
            break;
          case 'waiting_permission': {
            const izin = await new Promise<boolean | undefined>(coz => {
              bekleyenler.set(olay.reqId, coz);
              durdur.signal.addEventListener('abort', () => coz(undefined), { once: true });
            });
            bekleyenler.delete(olay.reqId);
            if (izin === undefined) return iptalSonucu(rapor);
            yay(normalizer.normalle({ type: 'permission_resolved', reqId: olay.reqId, izin }));
            break;
          }
          default: break;
        }
      }
      return {
        durum: hata === undefined ? 'tamam' : 'hata', rapor, cikisKodu: 0, reddedilenler: [],
        ...(hata === undefined ? {} : { hata }), ...(kullanim ? { kullanim } : {}),
      };
    };

    const bitti = oynat().catch((e: unknown): KosuSonucu => ({
      durum: 'hata', rapor: '', cikisKodu: null, reddedilenler: [], hata: e instanceof Error ? e.message : String(e),
    }));

    return {
      bitti,
      async iptal() {
        durdur.abort();
        await bitti;
      },
      onayCoz(reqId, izin) {
        bekleyenler.get(reqId)?.(izin);
      },
    };
  }
}

function iptalSonucu(rapor: string): KosuSonucu {
  return { durum: 'iptal', rapor, cikisKodu: null, reddedilenler: [] };
}
