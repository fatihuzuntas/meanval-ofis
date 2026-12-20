// Son ekranı yerel depoda tutar: yenilemede ve PWA yeniden açılışında kalınan yerden devam edilir.
const ANAHTAR = 'cep.sonEkran';
/** Bu süreden eski kayıt yok sayılır; uzun aradan sonra ana ekran açılır. */
export const KAYIT_OMRU_MS = 2 * 60 * 60 * 1000;

type DepoYuzu = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function varsayilanDepo(): DepoYuzu | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Kayıtlı ekran adı; yalnız izinli kümedeyse ve taze ise döner. */
export function ekranOku(izinli: ReadonlySet<string>, simdi: number, depo: DepoYuzu | null = varsayilanDepo()): string | null {
  try {
    const ham = depo?.getItem(ANAHTAR);
    if (ham == null) return null;
    const v: unknown = JSON.parse(ham);
    if (typeof v !== 'object' || v === null || !('e' in v) || !('t' in v)) return null;
    if (typeof v.e !== 'string' || typeof v.t !== 'number' || !izinli.has(v.e)) return null;
    return simdi - v.t >= 0 && simdi - v.t <= KAYIT_OMRU_MS ? v.e : null;
  } catch {
    return null;
  }
}

export function ekranYaz(ekran: string, simdi: number, depo: DepoYuzu | null = varsayilanDepo()): void {
  try {
    depo?.setItem(ANAHTAR, JSON.stringify({ e: ekran, t: simdi }));
  } catch {
    // Depo dolu ya da kapalı: kayıt olmadan devam edilir.
  }
}

export function ekranSil(depo: DepoYuzu | null = varsayilanDepo()): void {
  try {
    depo?.removeItem(ANAHTAR);
  } catch {
    // Yok say.
  }
}
