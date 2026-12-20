// Görevleri güne göre gruplar (masaüstündeki `sekmeler/terminal/gunGruplari.ts` ile aynı kural): Bugün, Dün, haftanın günü, eskisi tarihle.
// Gün, oturumun son etkinliğinden çıkar; 3 gün önce açılıp bugün süren oturum Bugün'e düşer.

export interface GunGrubu<T> {
  /** Yerel gün başının zaman damgası (sıralama ve React anahtarı). */
  gun: number;
  etiket: string;
  ogeler: T[];
}

const GUN_MS = 86_400_000;
const HAFTA_GUNLERI = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'] as const;
const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'] as const;

function gunBasi(ms: number): number {
  const t = new Date(ms);
  return new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
}

/** Gün başı `gun` için başlık; `simdi`'ye göre Bugün / Dün · Cumartesi / Perşembe / 5 Aralık Cuma. */
export function gunEtiketi(gun: number, simdi: number): string {
  // Yaz saati geçişinde gün 23/25 saat olabilir: yuvarlama farkı tam güne çeker.
  const fark = Math.round((gunBasi(simdi) - gun) / GUN_MS);
  const t = new Date(gun);
  const haftaGunu = HAFTA_GUNLERI[t.getDay()] ?? '';
  if (fark <= 0) return 'Bugün';
  if (fark === 1) return `Dün · ${haftaGunu}`;
  if (fark < 7) return haftaGunu;
  const yil = t.getFullYear() === new Date(simdi).getFullYear() ? '' : ` ${String(t.getFullYear())}`;
  return `${String(t.getDate())} ${AYLAR[t.getMonth()] ?? ''}${yil} ${haftaGunu}`;
}

/**
 * Öğeleri güne böler; gruplar yeniden eskiye, grup içi sıra korunur. `bugunde` true olan öğe (ör. canlı oturum)
 * zamanı ne olursa olsun Bugün'e düşer.
 */
export function gunlereBol<T>(
  ogeler: readonly T[], zaman: (o: T) => number, simdi: number, bugunde?: (o: T) => boolean,
): GunGrubu<T>[] {
  const bugun = gunBasi(simdi);
  const gruplar = new Map<number, T[]>();
  for (const o of ogeler) {
    const gun = bugunde?.(o) === true ? bugun : Math.min(gunBasi(zaman(o)), bugun);
    const liste = gruplar.get(gun);
    if (liste === undefined) gruplar.set(gun, [o]);
    else liste.push(o);
  }
  return [...gruplar.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([gun, liste]) => ({ gun, etiket: gunEtiketi(gun, simdi), ogeler: liste }));
}
