// Süre sınırlı bekleme (servis.ts'ten ayrıldı): host kapanışı ve çıkışta kimlik doğrulaması için.

/** Söz en çok `ms` beklenir; hata yutulur. Süre dolmadan bittiyse true. */
export async function sinirli(soz: Promise<void>, ms: number): Promise<boolean> {
  let zamanlayici: ReturnType<typeof setTimeout> | undefined;
  const sure = new Promise<boolean>((coz) => { zamanlayici = setTimeout(() => coz(false), ms); zamanlayici.unref?.(); });
  try {
    return await Promise.race([soz.then(() => true, () => true), sure]);
  } finally {
    clearTimeout(zamanlayici);
  }
}
