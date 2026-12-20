// Yerleşimin ürettiği sabit kanat/oda kimlikleri (YAML kimlikleriyle çakışmayacak biçimde). YAML kimlik deseni
// `^[A-Za-z0-9][A-Za-z0-9._-]*$` iki nokta içermez; üretilen oda kimlikleri `:` taşıyarak desenin dışında kalır.

export const CEKIRDEK_KANAT = 'cekirdek';
export const KISISEL_KURUM = 'kisisel';
/** Ortak proje odalarının kanadı (son kanat; ortak alan bloğuna komşu). */
export const PROJE_KANAT = 'proje-odalari';
/** Kişisel odalar yokken (kayıt modu dahil) patron süitini taşıyan kurumsuz kanat. */
export const PATRON_KANAT = 'patron-suiti';
/** Kullanıcının patron odası (YAML deseninin dışında; aynı adlı YAML odası çalışmaya devam eder). */
export const PATRON_ODA_ID = 'suit:patron';
/** Kişisel oda yokken (kayıt modu) patron süitinin güney ayak izindeki nötr oda (YAML deseninin dışında). */
export const TOPLANTI_ODA_ID = 'suit:toplanti';
/** Prestij düzeninde prestijsiz kurum odasından taşınan yönetim çalışanı için GM odası yoksa açılan çekirdek oda. */
export const TASINAN_GM_ODA_ID = 'tasinan:gm';
/** Prestij düzeninde prestijsiz kurum odasından taşınan rol çalışanlarının ortak çekirdek odası. */
export const TASINAN_ROL_ODA_ID = 'tasinan:rol';

/** Ortak alan bölgesinin yer/kapı kimlik gövdesi: `ortak:<bölge>` (YAML oda kimliğinden türetilemez). */
export function ortakAlanId(bolge: string): string {
  return `ortak:${bolge}`;
}

/** Kurumu tanımlı odası olmayan kurum için üretilen oda kimliği (YAML kimliğiyle çakışamaz). */
export function sentetikOdaId(kurumId: string): string {
  return `kanat:${kurumId}`;
}

/** Sentetik ortak proje odası kimliği (1'den başlar). */
export function sentetikProjeOdaId(sira: number): string {
  return `proje-odasi-${sira}`;
}

/** Kurum odaları dolunca açılan taşma odası kimliği (1'den başlar; YAML kimliğiyle çakışamaz). */
export function sentetikEkipOdaId(kurumId: string, sira: number): string {
  return `kanat:${kurumId}:ekip:${sira}`;
}
