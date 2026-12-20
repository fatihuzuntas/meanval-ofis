// tools/ofis-mac yardımcısını execFile ile çağırır, JSON çıktıyı doğrulayıp normalize eder.
// Node yerel modülü değildir (s.1368). Ortam değişkeni geçirilmez; çıktı loglanmaz.
// S10: TCC sorumlusu MeanvalOfis.app olsun diye yalnız app açıkken çağrılır (servis denetler).
import { execFile } from 'node:child_process';
import type { TakvimKaynakDurumu } from '@ofis/contracts';
import { z } from 'zod';
import { anCoz, gunMu, istanbulGunBasi, type GorevGirdisi, type OlayGirdisi } from './tipler.js';

export type EventKitCalistirici = (argv: readonly string[]) => Promise<string>;

const CIKTI_SINIRI = 8 * 1024 * 1024;

export function eventKitCalistiriciKur(yol: string, zamanAsimiMs = 20_000): EventKitCalistirici {
  return argv => new Promise((coz, reddet) => {
    // İzin diyaloğu kullanıcı yanıtını bekler (yardımcı 120 sn'de kendisi keser).
    const sure = argv[0] === 'izin-iste' ? 130_000 : zamanAsimiMs;
    execFile(yol, [...argv], {
      encoding: 'utf8', timeout: sure, killSignal: 'SIGKILL', maxBuffer: CIKTI_SINIRI, env: {}, windowsHide: true,
    }, (hata, stdout) => {
      if (hata) reddet(new Error('ofis-mac çalıştırılamadı'));
      else coz(stdout);
    });
  });
}

const IzinSemasi = z.enum(['tamam', 'izin_yok', 'izin_sorulmadi', 'izin_kisitli']);
const Takvim = z.object({ id: z.string().min(1), ad: z.string(), hesap: z.string() });
const Olay = z.object({
  takvimId: z.string().min(1), id: z.string().min(1), baslik: z.string(), tumGun: z.boolean(),
  baslangic: z.string(), bitis: z.string(), iptal: z.boolean(), icalUid: z.string().min(1).optional(),
  baslangicGun: z.string().optional(), bitisGun: z.string().optional(),
  ozgunBaslangic: z.string().optional(), ozgunGun: z.string().optional(),
});
const Animsatici = z.object({
  listeId: z.string().min(1), id: z.string().min(1), baslik: z.string(), tamamlandi: z.boolean(),
  vadeGun: z.string().optional(), vadeAni: z.string().optional(),
});
const TakvimCiktisi = z.object({
  surum: z.literal(1), durum: IzinSemasi.or(z.literal('hata')),
  takvimler: z.array(Takvim).optional(), olaylar: z.array(Olay).optional(),
});
const AnimsaticiCiktisi = z.object({
  surum: z.literal(1), durum: IzinSemasi.or(z.literal('hata')),
  listeler: z.array(Takvim).optional(), animsaticilar: z.array(Animsatici).optional(),
});
const IzinCiktisi = z.object({ surum: z.literal(1), durum: IzinSemasi.or(z.literal('zaman_asimi')) });

export interface EventKitListesi<T> {
  durum: TakvimKaynakDurumu;
  kaynaklar: Array<{ id: string; ad: string; hesap: string; kayitlar: T[] }>;
}

async function oku<T>(calistir: EventKitCalistirici, argv: readonly string[], sema: z.ZodType<T>): Promise<T | null> {
  try {
    const metin = await calistir(argv);
    const sonuc = sema.safeParse(JSON.parse(metin));
    return sonuc.success ? sonuc.data : null;
  } catch {
    return null;
  }
}

function olayNormalize(o: z.infer<typeof Olay>): OlayGirdisi | null {
  let baslangic: number | null;
  let bitis: number | null;
  let ozgun = 0;
  if (o.tumGun) {
    if (o.baslangicGun === undefined || o.bitisGun === undefined || !gunMu(o.baslangicGun) || !gunMu(o.bitisGun)) return null;
    baslangic = istanbulGunBasi(o.baslangicGun);
    bitis = istanbulGunBasi(o.bitisGun);
    if (o.ozgunGun !== undefined && gunMu(o.ozgunGun)) ozgun = istanbulGunBasi(o.ozgunGun);
  } else {
    baslangic = anCoz(o.baslangic);
    bitis = anCoz(o.bitis);
    ozgun = anCoz(o.ozgunBaslangic) ?? 0;
  }
  if (baslangic === null || bitis === null || bitis < baslangic) return null;
  return {
    extId: o.id, ozgunBaslangic: ozgun, baslangic, bitis, tumGun: o.tumGun, iptal: o.iptal, baslik: o.baslik,
    ...(o.icalUid === undefined ? {} : { icalUid: o.icalUid }),
    ...(o.tumGun && o.baslangicGun !== undefined && o.bitisGun !== undefined ? { baslangicGun: o.baslangicGun, bitisGun: o.bitisGun } : {}),
  };
}

function grupla<K, T>(kaynaklar: Array<{ id: string; ad: string; hesap: string }>, kayitlar: K[], anahtar: (k: K) => string, donustur: (k: K) => T | null) {
  return kaynaklar.map(t => ({
    ...t,
    kayitlar: kayitlar.filter(k => anahtar(k) === t.id).map(donustur).filter((x): x is T => x !== null),
  }));
}

export async function eventKitTakvimOku(calistir: EventKitCalistirici, gun: number): Promise<EventKitListesi<OlayGirdisi>> {
  const cikti = await oku(calistir, ['takvim', '--gun', String(gun)], TakvimCiktisi);
  if (cikti === null) return { durum: 'hata', kaynaklar: [] };
  if (cikti.durum !== 'tamam') return { durum: cikti.durum, kaynaklar: [] };
  return { durum: 'tamam', kaynaklar: grupla(cikti.takvimler ?? [], cikti.olaylar ?? [], o => o.takvimId, olayNormalize) };
}

export async function eventKitAnimsaticiOku(calistir: EventKitCalistirici, gun: number): Promise<EventKitListesi<GorevGirdisi>> {
  const cikti = await oku(calistir, ['animsatici', '--gun', String(gun)], AnimsaticiCiktisi);
  if (cikti === null) return { durum: 'hata', kaynaklar: [] };
  if (cikti.durum !== 'tamam') return { durum: cikti.durum, kaynaklar: [] };
  const donustur = (a: z.infer<typeof Animsatici>): GorevGirdisi | null => a.tamamlandi ? null : {
    extId: a.id, baslik: a.baslik,
    vadeGun: a.vadeGun !== undefined && gunMu(a.vadeGun) ? a.vadeGun : null,
    vadeAni: anCoz(a.vadeAni),
  };
  return { durum: 'tamam', kaynaklar: grupla(cikti.listeler ?? [], cikti.animsaticilar ?? [], a => a.listeId, donustur) };
}

export async function eventKitIzinIste(
  calistir: EventKitCalistirici, tur: 'takvim' | 'animsatici',
): Promise<z.infer<typeof IzinCiktisi>['durum'] | 'hata'> {
  const cikti = await oku(calistir, ['izin-iste', tur], IzinCiktisi);
  return cikti?.durum ?? 'hata';
}
