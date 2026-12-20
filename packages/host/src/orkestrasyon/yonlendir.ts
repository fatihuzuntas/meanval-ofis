import { setImmediate as sonrakiTur } from 'node:timers/promises';
import {
  GOREV_HATA_KODLARI as K, redact, SaglayiciIdSemasi,
  type GorevMesajParams, type GorevMesajSonucu, type GorevYanitlaParams,
  type GorevYonlendirParams, type GorevYonlendirSonucu, type KosuBaslatmaSonucu,
} from '@ofis/contracts';
import type { AdaptorKaydi } from '../baslat/adaptorler.js';
import type { EkServisi } from '../ekler/servis.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { komutAyristir } from './komut.js';
import { YARIM_DURUMLAR, type GorevDeposu, type KosuSatiri } from './depo.js';
import type { CalisanKosu } from './kosu.js';
import type { SabitProfil } from './profil.js';
import type { ProfilDegisimi } from './profilDegisim.js';

interface MesajBagi {
  depo: Pick<GorevDeposu, 'gorev' | 'gorevSonKosusu'>;
  ekler: Pick<EkServisi, 'kayitModuAcik'>;
  calisan(id: string): CalisanKosu | undefined;
}

interface YonlendirmeBagi extends MesajBagi {
  depo: MesajBagi['depo'] & Pick<GorevDeposu, 'kosu'>;
  ekler: MesajBagi['ekler'] & Pick<EkServisi, 'gorevIcinDogrula'>;
  adaptorler: Pick<AdaptorKaydi, 'al'>;
  kilitler: Set<string>;
  yanitla(p: GorevYanitlaParams): Promise<KosuBaslatmaSonucu>;
  oturumKapisi(k: KosuSatiri, yine: boolean | undefined): Promise<SabitProfil | null>;
  profilDegistir(eski: SabitProfil, degisim: ProfilDegisimi): Promise<SabitProfil | null>;
  devam(k: KosuSatiri, mesaj: string, profil?: SabitProfil): Promise<{ gorevId: string; runId: string }>;
}

export function profilSecimi({ model, effort }: Pick<GorevYanitlaParams, 'model' | 'effort'>): ProfilDegisimi | undefined {
  if (model === undefined && effort === undefined) return undefined;
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}

function komutuReddet(mesaj: string): void {
  if (komutAyristir(mesaj) !== null) {
    throw new IpcHatasi('gecersiz_istek', 'Komut yalnız bitmiş göreve yanıt olarak gönderilir');
  }
}

const mesgul = () => new IpcHatasi(K.kosuMesgul, 'Koşu başlıyor ya da önceki yönlendirme işleniyor; birazdan yeniden dene');
/** Sert kesmeden sonra devam yalnız bu durumlardan açılır (ör. `external` ya da hâlâ süren kayıt değil). */
const DEVAM_DURUMLARI: readonly string[] = ['bitti', 'hata', 'iptal', 'interrupted'];

function sonKosuyuAl(b: MesajBagi, gorevId: string, kosuId?: string): KosuSatiri | undefined {
  const k = b.depo.gorevSonKosusu(gorevId);
  if (kosuId !== undefined && k?.id !== kosuId) throw new IpcHatasi(K.devamEdilemez, 'Koşu değişti');
  return k;
}

async function kosununBirakilmasiniBekle(b: MesajBagi, id: string): Promise<void> {
  const son = performance.now() + 5_000;
  while (b.calisan(id) !== undefined) {
    if (performance.now() >= son) throw new IpcHatasi(K.devamEdilemez, 'Koşu kapanışı tamamlanmadı; tekrar dene');
    await sonrakiTur();
  }
}

async function bitenGoreviYanitla(
  b: YonlendirmeBagi, { kosuId, ...p }: GorevYonlendirParams, k: KosuSatiri,
): Promise<GorevYonlendirSonucu> {
  sonKosuyuAl(b, p.gorevId, kosuId ?? k.id);
  const durum = b.depo.gorev(p.gorevId)?.status;
  if (durum !== 'bitti' && durum !== 'hata' && durum !== 'iptal') {
    throw new IpcHatasi(K.devamEdilemez, 'Koşu henüz başlamadı');
  }
  return { ...await b.yanitla(p), yol: 'yeni_kosu' };
}

async function sertYonlendir(
  b: YonlendirmeBagi, p: GorevYonlendirParams, k: KosuSatiri, calisan: CalisanKosu, mesaj: string, degisim?: ProfilDegisimi,
): Promise<GorevYonlendirSonucu> {
  const id = SaglayiciIdSemasi.safeParse(k.provider);
  if (!id.success || b.adaptorler.al(id.data)?.yetenekler.resume !== true) {
    throw new IpcHatasi(K.devamEdilemez, 'Bu koşu oturumdan sürdürülemez');
  }
  if (b.depo.kosu(k.id)?.session_id == null) {
    throw new IpcHatasi(K.devamEdilemez, 'Koşu henüz oturum açmadı; birkaç saniye sonra dene ya da iptal et');
  }
  const eski = await b.oturumKapisi(k, p.yineDeCalistir);
  if (eski === null) throw new IpcHatasi(K.devamEdilemez, 'Koşu profili okunamadı');
  const profil = degisim === undefined ? undefined : await b.profilDegistir(eski, degisim) ?? undefined;

  const guncel = sonKosuyuAl(b, p.gorevId, k.id);
  if (b.calisan(k.id) !== calisan || guncel === undefined || !YARIM_DURUMLAR.includes(guncel.status)) {
    await kosununBirakilmasiniBekle(b, k.id);
    return bitenGoreviYanitla(b, p, k);
  }
  await calisan.durdur('iptal');
  // Görev sonu ve zincir dinleyicileri de tamamlanmış olmalı.
  await kosununBirakilmasiniBekle(b, k.id);
  const taze = sonKosuyuAl(b, p.gorevId, k.id);
  if (taze?.session_id == null) {
    throw new IpcHatasi(K.devamEdilemez, 'Koşu durduruldu ama oturum yok; Adımı baştan çalıştır');
  }
  if (!DEVAM_DURUMLARI.includes(taze.status)) throw new IpcHatasi(K.devamEdilemez, 'Koşu durumu değişti; güncel koşuyu denetle');
  // Kapanan koşunun maliyeti artık kayıtlı: kota kapısı yeniden.
  await b.oturumKapisi(taze, p.yineDeCalistir);
  try {
    const { gorevId, runId } = await b.devam(taze, mesaj, profil);
    return { gorevId, kosuId: runId, oncekiKosuId: k.id, durum: b.depo.kosu(runId)?.status ?? 'kuyrukta', yol: 'yeni_kosu' };
  } catch {
    throw new IpcHatasi(K.devamEdilemez, 'Koşu sürdürülemedi; güncel koşuyu denetle');
  }
}

export async function gorevYonlendir(p: GorevYonlendirParams, b: YonlendirmeBagi): Promise<GorevYonlendirSonucu> {
  b.ekler.gorevIcinDogrula(p.gorevId);
  const gorev = b.depo.gorev(p.gorevId);
  if (gorev === undefined) throw new IpcHatasi(K.gorevYok, 'Görev bulunamadı');
  if (gorev.sensitivity === 'finans') throw new IpcHatasi(K.devamEdilemez, 'Finans koşusu tek çağrıdır');
  const k = sonKosuyuAl(b, p.gorevId, p.kosuId);
  komutuReddet(p.mesaj);
  const mesaj = redact(p.mesaj);
  // Redaksiyon uzun bir komut argümanını kısaltabilir.
  if (mesaj !== p.mesaj) komutuReddet(mesaj);
  if (k === undefined || k.status === 'kuyrukta' || k.status === 'limit_bekliyor') {
    throw new IpcHatasi(K.devamEdilemez, 'Koşu henüz başlamadı');
  }
  if (b.kilitler.has(p.gorevId)) throw new IpcHatasi(K.devamEdilemez, 'Görev zaten yönlendiriliyor');
  b.kilitler.add(p.gorevId);
  try {
    const calisan = b.calisan(k.id);
    if (calisan === undefined) return await bitenGoreviYanitla(b, p, k);
    if (calisan.mudahaleMesgul()) throw mesgul();
    const degisim = profilSecimi(p);
    if (degisim === undefined && gorev.sensitivity === 'is' && !b.ekler.kayitModuAcik) {
      // Canlı yol da yeni talimattır: kota kapısı (ofis_dur / günlük tavan) sert yolla aynı.
      await b.oturumKapisi(k, p.yineDeCalistir);
      if (await calisan.yumusakKes(mesaj)) {
        return { gorevId: p.gorevId, kosuId: k.id, oncekiKosuId: null, durum: b.depo.kosu(k.id)?.status ?? k.status, yol: 'canli' };
      }
    }
    return await sertYonlendir(b, p, k, calisan, mesaj, degisim);
  } finally {
    b.kilitler.delete(p.gorevId);
  }
}

export function gorevMesaj(p: GorevMesajParams, b: MesajBagi): GorevMesajSonucu {
  const gorev = b.depo.gorev(p.gorevId);
  if (gorev === undefined) throw new IpcHatasi(K.gorevYok, 'Görev bulunamadı');
  if (b.ekler.kayitModuAcik) throw new IpcHatasi('kayit_modu', 'Kayıt modunda ara mesaj gönderilemez');
  if (gorev.sensitivity !== 'is') throw new IpcHatasi(K.mesajDesteklenmiyor, 'Hassas görev ara mesaj almıyor');
  const k = sonKosuyuAl(b, p.gorevId, p.kosuId);
  const calisan = b.calisan(p.kosuId);
  const aktifDegil = () => new IpcHatasi(K.kosuAktifDegil, 'Koşu sürmüyor; bitince yanıt yaz');
  if (calisan === undefined || k === undefined || !YARIM_DURUMLAR.includes(k.status)) throw aktifDegil();
  komutuReddet(p.mesaj);
  if (k.status === 'basliyor') throw mesgul();
  const sonuc = calisan.mesajGonder(redact(p.mesaj));
  if (sonuc === 'kapali') throw aktifDegil();
  if (sonuc === 'mesgul') throw mesgul();
  if (sonuc === 'desteklenmiyor') {
    throw new IpcHatasi(K.mesajDesteklenmiyor, "Bu çalışan ara mesaj almıyor; Durdur ve yönlendir'i kullan");
  }
  return { gorevId: p.gorevId, kosuId: p.kosuId, iletildi: true };
}
