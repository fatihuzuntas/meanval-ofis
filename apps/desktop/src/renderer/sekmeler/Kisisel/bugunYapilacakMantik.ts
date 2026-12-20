// Bugünkü yapılacaklar için saf yardımcılar (saat, gecikme, ertelemede gün).
import type { NotOgesi } from '@ofis/contracts';

const SAAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** İstanbul saati, 'HH:MM'. */
export function istanbulSaati(ms: number): string {
  return SAAT.format(ms);
}

/** Bugün vadeli, saati olan ve saati şimdiden önce olan öğe mi. */
export function saatiGectiMi(o: Pick<NotOgesi, 'vade' | 'vadeSaati'>, gun: string, saat: string): boolean {
  return o.vade === gun && o.vadeSaati !== null && o.vadeSaati < saat;
}

/** 'YYYY-MM-DD' + 1 gün (UTC aritmetiği). */
export function sonrakiGun(gun: string): string {
  const [y, a, g] = gun.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (a ?? 1) - 1, (g ?? 1) + 1)).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' + n gün (UTC aritmetiği; n negatif de olabilir). */
export function gunEkle(gun: string, n: number): string {
  const [y, a, g] = gun.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (a ?? 1) - 1, (g ?? 1) + n)).toISOString().slice(0, 10);
}

/** Geçerli takvim günüyse öğlen UTC zamanı; bozuk ya da taşan gün (2026-02-30) null (gidiş-dönüş kontrolü). */
function gunZamani(gun: string): number | null {
  const t = Date.parse(`${gun}T12:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== gun ? null : t;
}

const GUN_BASLIK = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', weekday: 'long' });

/** 'YYYY-MM-DD' → '25 Kasım Çarşamba'; geçersiz günde ham metin (fırlatmaz). */
export function gunBasligi(gun: string): string {
  const t = gunZamani(gun);
  return t === null ? gun : GUN_BASLIK.format(t);
}

const KISA_TARIH = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const KISA_TARIH_YIL = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

/** Geciken işin vade etiketi: dün → 'Dün', daha eskisi → '21 Kas' (yıl farklıysa yılla); gecikmemişse null.
 *  Geçersiz ya da taşan vade (eski kasa satırı) ham metinle gösterilir, asla fırlatmaz. */
export function gecikmeEtiketi(vade: string | null, gun: string): string | null {
  if (vade === null || vade >= gun) return null;
  const t = gunZamani(vade);
  if (t === null) return vade;
  if (vade === gunEkle(gun, -1)) return 'Dün';
  const bicim = vade.slice(0, 4) === gun.slice(0, 4) ? KISA_TARIH : KISA_TARIH_YIL;
  return bicim.format(t);
}

export interface YaklasanGun { gun: string; ogeler: NotOgesi[] }

/** Bugünden sonraki 7 gün (+1..+7): açık, vadeli, yerel öğeler; gün başına saatliler saatle, saatsizler ardından. */
export function yaklasanGunler(ogeler: readonly NotOgesi[], gun: string): YaklasanGun[] {
  const son = gunEkle(gun, 7);
  const secili = ogeler.filter((o) => o.kaynak === 'yerel' && o.durum === 'acik' && o.vade !== null && o.vade > gun && o.vade <= son);
  const gunler = [...new Set(secili.map((o) => o.vade as string))].sort();
  return gunler.map((g) => ({
    gun: g,
    ogeler: secili.filter((o) => o.vade === g).sort((a, b) =>
      Number(a.vadeSaati === null) - Number(b.vadeSaati === null) || (a.vadeSaati ?? '').localeCompare(b.vadeSaati ?? '')),
  }));
}
