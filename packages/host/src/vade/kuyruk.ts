import type { OutboxKanali, VadeKaynagi } from '@ofis/contracts';
import type { VadeKasaKaynaklari } from '../finans/kayit.js';
import type { FinansServisi } from '../finans/zamanlayici.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OutboxDeposu } from '../outbox/depo.js';
import type { OutboxPolitikasi } from '../outbox/politika.js';
import { birlestir, type VadeBirlestirSonucu } from './birlestir.js';
import { grupluVadeyiKuyrugaAl, vadeTeslimGrubu } from './teslimGrubu.js';
import { uretici, vadeDedupeAnahtariCoz, vadeKontrolZamaniGeldiMi } from './uretici.js';

interface VadeKuyrukSecenekleri {
  depo: OutboxDeposu;
  politika: OutboxPolitikasi;
  yazici: OlayYazici;
  finansServisi?: Pick<FinansServisi, 'gorunumAl'>;
  kasaKaynak?: VadeKasaKaynaklari & { donemleriYaz?(donemler: VadeBirlestirSonucu['yetkiliDonemler']): void };
  kanallar?: readonly OutboxKanali[];
  vadePencereGun?: () => readonly number[] | undefined;
}

export function vadeleriKuyrugaAl(sec: VadeKuyrukSecenekleri, simdi: number): void {
  const gorunum = sec.finansServisi?.gorunumAl();
  const finans = gorunum?.durum === 'guncel' ? gorunum : null;
  const faturalar = sec.kasaKaynak?.faturalar();
  const baglar = sec.kasaKaynak?.baglar?.();
  const pencereGun = sec.vadePencereGun?.();
  const etkinKaynaklar: VadeKaynagi[] = [];
  if (finans !== null) etkinKaynaklar.push('payment', 'customer_service', 'project_domain');
  if (faturalar !== undefined) etkinKaynaklar.push('bill');

  const { kalemler, teslimKimlikleri, yetkiliDonemler } = birlestir({
    finans, simdiMs: simdi, ...(faturalar ? { faturalar } : {}), ...(baglar ? { baglar } : {}),
  });
  if (yetkiliDonemler.length > 0) sec.kasaKaynak?.donemleriYaz?.(yetkiliDonemler);
  const mevcutSatirlar = sec.depo.vadeSatirlari().map(({ dedupe_key, status }) => ({
    dedupeKey: dedupe_key, status: status === 'iptal' ? 'gecersiz' as const : status,
  }));
  const sonuc = uretici({
    kalemler, teslimKimlikleri, mevcutSatirlar, etkinKaynaklar, simdiMs: simdi, ...(pencereGun ? { pencereGun } : {}),
    ...(sec.kanallar === undefined ? {} : { kanallar: sec.kanallar }),
  });
  for (const anahtar of sonuc.gecersizAnahtarlar) {
    const parca = vadeDedupeAnahtariCoz(anahtar);
    if (parca !== null) sec.depo.anahtarlaIptal(parca.kanal, anahtar);
  }
  for (const aday of sonuc.adaylar) {
    if (!vadeKontrolZamaniGeldiMi(simdi)) break;
    const izin = sec.politika.izin(aday.channel, aday.topic);
    if (izin !== null) {
      const girdi = { ...aday, policyRevision: izin.revizyon };
      if (sec.depo.vadeYenidenEtkinlestir(girdi, simdi)) continue;
      const grup = vadeTeslimGrubu(aday, sonuc.isGunu, izin.aliciHash);
      if (grup === null) sec.depo.olaylaEkle(sec.yazici, girdi, simdi);
      else grupluVadeyiKuyrugaAl(sec.depo, sec.yazici, girdi, grup, simdi);
    }
  }
}
