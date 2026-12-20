// Maskenin tutar OLMAYAN istisnaları: ay adlı tarih, saat, süre, e-posta, alan adı.
// Para birimi/sembol/çarpan/sayı bitişiğinde ya da finans bağlamlı cümlede istisna uygulanmaz (varsayılan red).
// Rakam sınıfı Unicode `\p{N}`: korunan biçimler ASCII rakamdır, başka yazıdaki rakam hiç korunmaz.
const L = String.raw`\p{L}`;
const B = String.raw`[^\S\n]`;
const EK = String.raw`(?:['’]${L}+)?`;
const GUN = '(?:0?[1-9]|[12]\\d|3[01])';
const AYLAR = '(?:ocak|şubat|subat|mart|nisan|mayıs|mayis|haziran|temmuz|ağustos|agustos|eylül|eylul|ekim|kasım|kasim|aralık|aralik)';
/** "ay" birimi: yalnız bilinen ekler ("ayda", "ayın"); "ayakkabı" gibi sözcükler süre sayılmaz. */
const AY_BIRIMI = String.raw`ay(?:d[ae]n?|d[ıi]r|[ıi]n?(?:d[ae])?|a|lar${L}*)?`;
/** "-lık/-lik/-luk" ekli biçim ("750 yıllık", "250 aylık") hizmet bedelidir, süre istisnası değildir. */
const SURE_BIRIMI = String.raw`(?:(?:gün|gun|hafta|yıl|yil|sene)(?!l[ıiuü][kğg])${L}*|${AY_BIRIMI})`;
const SAAT = '(?:[01]?\\d|2[0-3])';
const SAYI_ONCESI = String.raw`(?<![\p{N}.,:/-])`;
const SAYI_SONRASI = String.raw`(?![\p{N}.,:/-]*\p{N})`;

/** Sıra önemli: önce e-posta (alan adı parçası ayrı yakalanmasın), sonra alan adı, tarih, saat, süre. */
const ISTISNALAR: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\p{L}\d._%+-])[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.${L}{2,}(?![\p{L}\d-])`, 'gu'),
  new RegExp(String.raw`(?<![\p{L}\d@._-])(?:[\p{L}\d-]+\.)+${L}{2,}(?![\p{L}\d-])${EK}`, 'gu'),
  new RegExp(String.raw`${SAYI_ONCESI}${GUN}${B}*${AYLAR}${L}*${EK}(?:${B}+\d{4}(?!\p{N})${EK})?(?!\p{N})`, 'gu'),
  new RegExp(String.raw`${SAYI_ONCESI}${SAAT}:[0-5]\d${SAYI_SONRASI}${EK}`, 'gu'),
  new RegExp(String.raw`(?<!${L})saat${B}*${SAAT}(?::[0-5]\d)?${SAYI_SONRASI}${EK}(?!${L})`, 'gu'),
  new RegExp(String.raw`${SAYI_ONCESI}\d{1,3}${B}*${SURE_BIRIMI}${EK}(?!${L})`, 'gu'),
];

/** Para birimi ve çarpan kökü (alan adı etiketi ve TLD denetimi). */
const PARA_KOK = '(?:tl|try|usd|eur|gbp|lira|dolar|euro|avro|sterlin|kuruş|kurus|bin|milyon|milyar)';
const TLD_YASAK = new RegExp(`^${PARA_KOK}$`, 'u');
/** Tutar etiketi: tamamen rakam ya da rakam + para/çarpan ("15", "000tl", "45k", "45bin", "tl50"); "site24" tutar değil. */
const TUTAR_ETIKETI = new RegExp(String.raw`^(?:\p{N}+|\p{N}+(?:${PARA_KOK}\p{L}*|k)|${PARA_KOK}\p{N}+)$`, 'u');
/** Alan adında tutar etiketi ve TLD'de para/çarpan sözcüğü olamaz, ad kısmında harf bulunmalı. */
function alanAdiGecerli(m: string): boolean {
  const temiz = m.replace(/['’]\p{L}+$/u, '');
  const nokta = temiz.lastIndexOf('.');
  return !temiz.split('.').some((e) => TUTAR_ETIKETI.test(e)) && /\p{L}/u.test(temiz.slice(0, nokta))
    && !TLD_YASAK.test(temiz.slice(nokta + 1));
}

/** Para birimi ve çarpan sözcükleri (ekli: "liraya", "binde"); tek "k" yalnız ekli/eksiz kendi başına ("15k"). */
const PARA = String.raw`(?:(?:tl|try|usd|eur|gbp|lira|dolar|euro|avro|sterlin|kuruş|kurus|bin|milyon|milyar)${L}*|k(?!${L}))${EK}`;
const ONCE_PARA = new RegExp(String.raw`(?:[\p{Sc}%]|(?<!${L})${PARA}|\p{N})${B}*$`, 'u');
const SONRA_PARA = new RegExp(String.raw`^${B}*(?:[\p{Sc}%]|${PARA}(?!${L}))`, 'u');
const SONRA_SAYI = new RegExp(String.raw`^${B}*\p{N}`, 'u');
const PARA_SOZU = 'tl|try|usd|eur|gbp|lira|dolar|euro|avro|sterlin|kuruş|kurus';
/** Dar para listesi: istisna ve koruma kararı (e-posta, telefon, tarih, saat, süre, alan adı) yalnız buna bakar. */
export const FINANS_SOZU_DAR = String.raw`\p{Sc}|(?<!${L})(?:fiyat|ücret|ucret|tutar|taksit|ödem|odem|öden|oden|bütçe|butce|bedel|maliyet|kapora|peşin|pesin|indirim|kdv|tahsil|rakam|${PARA_SOZU})`;
/** Geniş finans bağlamı: yalnız sayı sözcüğü kararında (hizmet, ödeme planı, teklif, anlaşma dahil). */
export const FINANS_BAGLAMI = String.raw`${FINANS_SOZU_DAR}|(?<!${L})(?:vade|kalan|toplam|hosting|bakım|bakim|domain|sunucu|yenileme|abonelik|teklif|fatura|para(?!graf|lel)|avans|anlaş|anlas)`;
const FINANS_SOZU = new RegExp(FINANS_SOZU_DAR, 'u');
/** Cümle sınırı: ! ? ; satır sonu, ardından boşluk/son gelen nokta (alan adı ve "15.000" noktası bölmez). */
const SINIR = /[!?;\n]|\.(?=\s|$)/gu;

/** `[bas, son)` aralığını içeren cümlenin geri kalanı (aralığın kendisi hariç). */
export function cumle(metin: string, bas: number, son: number): string {
  let b = 0;
  let s = metin.length;
  for (const m of metin.matchAll(SINIR)) {
    if (m.index < bas) b = m.index + 1;
    else if (m.index >= son) { s = m.index; break; }
  }
  return metin.slice(b, bas) + metin.slice(son, s);
}

/**
 * Korunacak istisna aralıkları. `metin` küçük harfe indirilmiş ve önceden korunan biçimleri `\0` ile örtülmüş olmalı.
 * Bitişik sayı başka bir istisnanın başı/sonuysa ("1 yıl 2 ay") finans bitişiği sayılmaz.
 */
export function istisnaAraliklari(metin: string): [number, number][] {
  let ara = metin;
  const adaylar: [number, number][] = [];
  ISTISNALAR.forEach((d, i) => {
    for (const m of ara.matchAll(d)) {
      if (i === 1 && !alanAdiGecerli(m[0])) continue;
      adaylar.push([m.index, m.index + m[0].length]);
      ara = ara.slice(0, m.index) + '\u0002'.repeat(m[0].length) + ara.slice(m.index + m[0].length);
    }
  });
  adaylar.sort((a, b) => a[0] - b[0]);
  return adaylar.filter(([bas, son]) => {
    const once = metin.slice(0, bas);
    const sonra = metin.slice(son);
    const bosluk = /^[^\S\n]*/u.exec(sonra)?.[0].length ?? 0;
    const sonrakiAday = adaylar.some(([b]) => b === son + bosluk);
    const oncekiAday = adaylar.some(([, s]) => s === once.trimEnd().length && s < bas);
    if ((ONCE_PARA.test(once) && !oncekiAday) || SONRA_PARA.test(sonra)) return false;
    if (SONRA_SAYI.test(sonra) && !sonrakiAday) return false;
    return !FINANS_SOZU.test(cumle(metin, bas, son));
  });
}

/** Korunan biçim (tarih, telefon) para bitişiğinde ya da (telefonda) finans bağlamlı cümlede korunmaz. */
export function korumaGecerli(metin: string, bas: number, son: number, cumleBak: boolean): boolean {
  if (ONCE_PARA.test(metin.slice(0, bas)) || SONRA_PARA.test(metin.slice(son))) return false;
  return !cumleBak || !FINANS_SOZU.test(cumle(metin, bas, son));
}
