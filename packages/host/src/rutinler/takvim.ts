// Rutin takvimi (plan §11.4): saf `sonraki()` ve kaçan tetik hesabı; saat İstanbul yerel saatidir.
// Europe/Istanbul 2016'dan beri sabit UTC+03 (yaz saati yok); sabit ofset bu yüzden doğrudur.
import { istanbulGunu } from '../finans/tarih.js';
import { gunEkle } from '../zamanlayici/gunluk.js';

const GUN_MS = 86_400_000;
const ISTANBUL_OFSET = '+03:00';
/** Kaçan tetik taraması üst sınırı: çok eski ofis bu kadar geriye bakılmaz. */
const EN_COK_GERI_GUN = 400;
const EN_COK_ILERI_GUN = 62;

export interface RutinZamani {
  her: 'gun' | 'hafta' | 'ay';
  saat: string;
  /** hafta: 0=Pazar … 6=Cumartesi (varsayılan 1=Pazartesi); ay: 1-31 (ay kısaysa son gün; varsayılan 1). */
  gunu?: number | undefined;
  /** Yalnız günlük: epoch gün sayısı bu değere bölünen günler (durumsuz ızgara). */
  aralikGun?: number | undefined;
}

function ayGunSayisi(gun: string): number {
  const yil = Number(gun.slice(0, 4));
  const ay = Number(gun.slice(5, 7));
  return new Date(Date.UTC(yil, ay, 0)).getUTCDate();
}

function gunUyar(r: RutinZamani, gun: string): boolean {
  if (r.her === 'gun') return r.aralikGun === undefined || Math.floor(Date.parse(`${gun}T00:00:00Z`) / GUN_MS) % r.aralikGun === 0;
  if (r.her === 'hafta') return new Date(`${gun}T00:00:00Z`).getUTCDay() === (r.gunu ?? 1) % 7;
  const hedef = Math.max(1, r.gunu ?? 1);
  return Number(gun.slice(8, 10)) === Math.min(hedef, ayGunSayisi(gun));
}

/** İstanbul gününün HH:MM anı (epoch ms). */
export function gunSaatAni(gun: string, saat: string): number {
  return Date.parse(`${gun}T${saat}:00${ISTANBUL_OFSET}`);
}

/** `simdi`den KESİN sonraki planlı tetik; bulunamazsa null. */
export function rutinSonraki(r: RutinZamani, simdi: number): number | null {
  let gun = istanbulGunu(simdi);
  for (let i = 0; i <= EN_COK_ILERI_GUN; i += 1, gun = gunEkle(gun, 1)) {
    if (!gunUyar(r, gun)) continue;
    const an = gunSaatAni(gun, r.saat);
    if (an > simdi) return an;
  }
  return null;
}

/** (`sonra`, `simdi`] aralığındaki planlı tetikler, artan sırada. */
export function kacanTetikler(r: RutinZamani, sonra: number, simdi: number): number[] {
  if (simdi <= sonra) return [];
  const basla = Math.max(sonra, simdi - EN_COK_GERI_GUN * GUN_MS);
  const sonGun = istanbulGunu(simdi);
  const sonuc: number[] = [];
  for (let gun = istanbulGunu(basla); gun <= sonGun; gun = gunEkle(gun, 1)) {
    if (!gunUyar(r, gun)) continue;
    const an = gunSaatAni(gun, r.saat);
    if (an > basla && an <= simdi) sonuc.push(an);
  }
  return sonuc;
}
