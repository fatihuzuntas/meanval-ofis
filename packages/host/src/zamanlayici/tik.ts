export const TIK_MS = 60_000;
const UYKU_ESIGI_MS = 120_000;

export interface Tik {
  simdi: number;
  acilis: boolean;
  uykudanDondu: boolean;
}

interface ZamanlayiciSecenekleri {
  saat?: () => number;
  tik: (durum: Tik) => void | Promise<void>;
  hata: () => void;
}

export function zamanlayiciBaslat({ saat = Date.now, tik, hata }: ZamanlayiciSecenekleri): () => Promise<void> {
  let onceki: number | undefined;
  let calisan: Promise<void> | null = null;
  function tetikle(): void {
    if (calisan !== null) return;
    const simdi = saat();
    const durum = { simdi, acilis: onceki === undefined, uykudanDondu: onceki !== undefined && simdi - onceki > UYKU_ESIGI_MS };
    onceki = simdi;
    calisan = Promise.resolve().then(() => tik(durum)).catch(hata).finally(() => { calisan = null; });
  }
  const zamanlayici = setInterval(tetikle, TIK_MS);
  tetikle();
  return async () => {
    clearInterval(zamanlayici);
    await calisan;
  };
}
