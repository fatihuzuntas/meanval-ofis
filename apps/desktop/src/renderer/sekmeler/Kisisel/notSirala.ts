// Notlar listesi için saf yardımcılar: vade sırası ve gecikme rozeti (İstanbul günü, dakika duyarlı).
import type { NotOgesi } from '@ofis/contracts';
import { saatiGectiMi } from './bugunYapilacakMantik.js';

export type NotSirasi = 'olusturma' | 'vade';

type VadeAlani = Pick<NotOgesi, 'vade' | 'vadeSaati'>;

// Vade anahtarı: eski günler, bugün ve gelecek gün zaten tarih sırasıyla dizilir; saatsiz gün sonuna düşer; vadesiz en sonda.
function vadeAnahtari(o: VadeAlani): string | null {
  return o.vade === null ? null : `${o.vade} ${o.vadeSaati ?? '99:99'}`;
}

/** 'vade': eski günler, bugün/gelecek, vadesizler; eşit vadede gelen sıra korunur. 'olusturma': liste olduğu gibi. */
export function notSirala<T extends VadeAlani>(ogeler: readonly T[], sira: NotSirasi): T[] {
  if (sira === 'olusturma') return [...ogeler];
  return ogeler
    .map((o, i) => ({ o, i, k: vadeAnahtari(o) }))
    .sort((a, b) => {
      if (a.k === b.k) return a.i - b.i;
      if (a.k === null) return 1;
      if (b.k === null) return -1;
      return a.k < b.k ? -1 : 1;
    })
    .map((x) => x.o);
}

/** Açık öğe için rozet metni: geçmiş gün 'Gecikti', bugün saati geçmişse 'Saati geçti'; tamamlananda yok. */
export function gecikmeRozeti(o: Pick<NotOgesi, 'durum' | 'vade' | 'vadeSaati'>, gun: string, saat: string): 'Gecikti' | 'Saati geçti' | null {
  if (o.durum !== 'acik' || o.vade === null) return null;
  if (o.vade < gun) return 'Gecikti';
  return saatiGectiMi(o, gun, saat) ? 'Saati geçti' : null;
}
