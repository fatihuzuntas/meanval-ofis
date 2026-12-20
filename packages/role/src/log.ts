// Röle logu (mobil-uygulama §16): yalnız izinli alanlar; gövde, metin, endpoint yolu ve IP yazılmaz.

export type LogAlanlari = {
  /** Kısa kimlik (ilk 8 karakter alınır). */
  kimlik?: string;
  yon?: 'tm' | 'mt' | 'mac' | 'tel';
  boyut?: number;
  kod?: string | number;
};

export type LogYazici = (satir: string) => void;
export type Logcu = (olay: string, alanlar?: LogAlanlari) => void;

const OLAY_DESENI = /^[a-z][a-z0-9._-]{0,47}$/;
const KOD_DESENI = /^[a-z0-9_]{1,40}$/;

/** Logcu üretir; her satır tek JSON nesnesi, alanlar beyaz listeden süzülür. */
export function logcuOlustur(yaz: LogYazici, saat: () => number = Date.now): Logcu {
  return (olay, alanlar = {}) => {
    const satir: Record<string, string | number> = {
      zaman: saat(),
      olay: OLAY_DESENI.test(olay) ? olay : 'gecersiz_olay',
    };
    if (alanlar.kimlik !== undefined) satir.kimlik = alanlar.kimlik.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8);
    if (alanlar.yon !== undefined) satir.yon = alanlar.yon;
    if (alanlar.boyut !== undefined && Number.isSafeInteger(alanlar.boyut)) satir.boyut = alanlar.boyut;
    if (typeof alanlar.kod === 'number' && Number.isSafeInteger(alanlar.kod)) satir.kod = alanlar.kod;
    if (typeof alanlar.kod === 'string' && KOD_DESENI.test(alanlar.kod)) satir.kod = alanlar.kod;
    yaz(JSON.stringify(satir));
  };
}

/** Varsayılan yazıcı: stdout. */
export const stdoutYazici: LogYazici = (satir) => {
  process.stdout.write(`${satir}\n`);
};
