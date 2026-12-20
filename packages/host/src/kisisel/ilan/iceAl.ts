// Tarama dosyalarının güvenli okunması, ayrıştırılması ve görülen adreslerin temizlenmesi.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ILAN_URL_AZAMI, type IlanHazirKaynak } from '@ofis/contracts';
import { z } from 'zod';
import { VARSAYILAN_ESIK_PUAN } from './ayar.js';
import {
  ilanAnahtari, kaynakDenetle, urlNormallestir, uyumPuani,
  type IlanKaynagi, type KaynakRedNedeni, type SirketKaynagi,
} from './uyum.js';

/** İşlenen azami dosya boyutu (512 KiB). */
export const SONUC_AZAMI_BAYT = 512 * 1024;
/** İşlenen azami dolu JSONL satır sayısı. */
export const SONUC_AZAMI_SATIR = 300;
/** İşlenen azami tek satır boyutu (8 KiB). */
export const SONUC_AZAMI_SATIR_BAYT = 8 * 1024;
/** `gorulenler.txt` için varsayılan satır sınırı. */
export const GORULEN_VARSAYILAN_SINIR = 2000;

export type BasvuruBeyanDurumu = 'gonderildi' | 'belirsiz' | 'vazgecildi' | 'engel';
export type BasvuruKayitDurumu = 'basvuruldu' | 'belirsiz' | 'vazgecildi' | 'engel';

const IlanSatirSemasi = z.strictObject({
  tur: z.literal('ilan'),
  url: z.string().trim().min(1).max(ILAN_URL_AZAMI),
  ilanId: z.string().trim().max(120).optional(),
  baslik: z.string().trim().min(1).max(300),
  sirket: z.string().trim().max(200).optional(),
  konum: z.string().trim().max(200).optional(),
  aciklama: z.string().trim().max(4000),
  etiketler: z.array(z.string().trim().min(1).max(100)).max(40).optional(),
});

const BasvuruSatirSemasi = z.strictObject({
  tur: z.literal('basvuru'),
  url: z.string().trim().min(1).max(ILAN_URL_AZAMI),
  ilanId: z.string().trim().max(120).optional(),
  durum: z.enum(['gonderildi', 'belirsiz', 'vazgecildi', 'engel']),
  not: z.string().trim().max(500).optional(),
});

const SonucSatiriSemasi = z.discriminatedUnion('tur', [IlanSatirSemasi, BasvuruSatirSemasi]);

export interface SonucAyristirSecenek {
  /** İzinli hazır kaynaklar; verilmezse üç hazır kaynak da kabul edilir. */
  kaynaklar?: readonly IlanHazirKaynak[];
  /** İzinli şirket kariyer sayfaları. */
  sirketler?: readonly SirketKaynagi[];
  /** Uyum puanı ölçütleri. */
  olcutler?: readonly string[];
  /** `uygun` eşik puanı (varsayılan 60). */
  esikPuan?: number;
}

export interface IceAlinanIlan {
  anahtar: string;
  kaynak: IlanKaynagi;
  sirketId: string | null;
  url: string;
  ilanId: string | null;
  baslik: string;
  sirket: string | null;
  konum: string | null;
  aciklama: string;
  etiketler: string[];
  puan: number;
  eslesen: string[];
  eksik: string[];
  durum: 'yeni' | 'uygun';
}

export interface IceAlinanBasvuru {
  anahtar: string;
  kaynak: IlanKaynagi;
  sirketId: string | null;
  url: string;
  ilanId: string | null;
  durum: BasvuruBeyanDurumu;
  kayitDurumu: BasvuruKayitDurumu;
  not: string | null;
}

export interface SonucAyristirma {
  ilanlar: IceAlinanIlan[];
  basvurular: IceAlinanBasvuru[];
  reddedilen: { url: string; neden: KaynakRedNedeni }[];
  yinelenen: number;
  bozukSatir: number;
  kesildi: boolean;
  satirSiniri: boolean;
}

const bosluksaNull = (deger: string | undefined): string | null => (deger === undefined || deger === '' ? null : deger);

/** Dosyayı UTF-8 bayt sınırında satır sonuna çekerek keser; yarım kalan son satır atılır. */
function baytSinirla(ham: string): { metin: string; kesildi: boolean } {
  const bas = ham.length > SONUC_AZAMI_BAYT ? ham.slice(0, SONUC_AZAMI_BAYT + 1) : ham;
  const bayt = Buffer.from(bas, 'utf8');
  if (bayt.length <= SONUC_AZAMI_BAYT) return { metin: ham, kesildi: false };
  const parca = bayt.subarray(0, SONUC_AZAMI_BAYT);
  if (bayt[SONUC_AZAMI_BAYT] === 0x0a || bayt[SONUC_AZAMI_BAYT] === 0x0d) {
    return { metin: parca.toString('utf8'), kesildi: true };
  }
  const son = parca.lastIndexOf(0x0a);
  return { metin: son <= 0 ? '' : parca.subarray(0, son).toString('utf8'), kesildi: true };
}

function kaynakIzniDenetle(
  url: string,
  sirketler: readonly SirketKaynagi[],
  izinliHazir: ReadonlySet<IlanHazirKaynak> | null,
) {
  const d = kaynakDenetle(url, sirketler);
  if (!d.gecerli) return d;
  if (izinliHazir !== null && d.kaynak !== 'sirket' && !izinliHazir.has(d.kaynak)) {
    return { gecerli: false as const, neden: 'izinsiz_kaynak' as const };
  }
  return d;
}

/** `sonuc.jsonl` metnini güvenilmez veri olarak katı şema, boyut/satır sınırı, kaynak denetimi ve puanlamayla içe alır. */
export function sonucAyristir(icerik: string, secenek: SonucAyristirSecenek = {}): SonucAyristirma {
  const sirketler = secenek.sirketler ?? [];
  const olcutler = secenek.olcutler ?? [];
  const esikPuan = secenek.esikPuan ?? VARSAYILAN_ESIK_PUAN;
  const izinliHazir = secenek.kaynaklar === undefined ? null : new Set(secenek.kaynaklar);

  const sonuc: SonucAyristirma = {
    ilanlar: [], basvurular: [], reddedilen: [], yinelenen: 0, bozukSatir: 0, kesildi: false, satirSiniri: false,
  };

  const temizHam = icerik.startsWith('\uFEFF') ? icerik.slice(1) : icerik;
  const { metin, kesildi } = baytSinirla(temizHam);
  sonuc.kesildi = kesildi;

  const gorulenIlan = new Set<string>();
  const ilanUrlAnahtarlari = new Map<string, string | null>();
  const basvuruAdaylari: IceAlinanBasvuru[] = [];
  let islenenSatir = 0;

  for (const hamSatir of metin.replace(/\r\n?/g, '\n').split('\n')) {
    const satir = hamSatir.trim();
    if (satir === '') continue;
    if (islenenSatir >= SONUC_AZAMI_SATIR) {
      sonuc.satirSiniri = true;
      break;
    }
    islenenSatir += 1;
    if (Buffer.byteLength(satir, 'utf8') > SONUC_AZAMI_SATIR_BAYT) {
      sonuc.bozukSatir += 1;
      continue;
    }

    let hamNesne: unknown;
    try {
      hamNesne = JSON.parse(satir);
    } catch {
      sonuc.bozukSatir += 1;
      continue;
    }

    const dogrulama = SonucSatiriSemasi.safeParse(hamNesne);
    if (!dogrulama.success) {
      sonuc.bozukSatir += 1;
      continue;
    }
    const kayit = dogrulama.data;
    const d = kaynakIzniDenetle(kayit.url, sirketler, izinliHazir);
    if (!d.gecerli) {
      sonuc.reddedilen.push({ url: kayit.url, neden: d.neden });
      continue;
    }
    if (d.url.length > ILAN_URL_AZAMI) {
      sonuc.bozukSatir += 1;
      continue;
    }

    const ilanId = bosluksaNull(kayit.ilanId);
    const anahtar = ilanAnahtari(d.kaynak, d.sirketId, ilanId ?? undefined, d.url);

    if (kayit.tur === 'ilan') {
      const urlAnahtari = ilanAnahtari(d.kaynak, d.sirketId, undefined, d.url);
      const onceki = ilanUrlAnahtarlari.get(urlAnahtari);
      ilanUrlAnahtarlari.set(urlAnahtari, onceki === undefined || onceki === anahtar ? anahtar : null);
      if (gorulenIlan.has(anahtar)) {
        sonuc.yinelenen += 1;
        continue;
      }
      gorulenIlan.add(anahtar);
      const etiketler = kayit.etiketler ?? [];
      const uyum = uyumPuani(
        { baslik: kayit.baslik, aciklama: kayit.aciklama, ...(etiketler.length === 0 ? {} : { etiketler }) },
        olcutler,
      );
      sonuc.ilanlar.push({
        anahtar,
        kaynak: d.kaynak,
        sirketId: d.sirketId,
        url: d.url,
        ilanId,
        baslik: kayit.baslik,
        sirket: bosluksaNull(kayit.sirket),
        konum: bosluksaNull(kayit.konum),
        aciklama: kayit.aciklama,
        etiketler: [...etiketler],
        puan: uyum.puan,
        eslesen: uyum.eslesen,
        eksik: uyum.eksik,
        durum: !uyum.olcutYok && uyum.puan >= esikPuan ? 'uygun' : 'yeni',
      });
      continue;
    }

    basvuruAdaylari.push({
      anahtar,
      kaynak: d.kaynak,
      sirketId: d.sirketId,
      url: d.url,
      ilanId,
      durum: kayit.durum,
      kayitDurumu: kayit.durum === 'gonderildi' ? 'basvuruldu' : kayit.durum,
      not: bosluksaNull(kayit.not),
    });
  }

  const basvurular = new Map<string, IceAlinanBasvuru>();
  for (const b of basvuruAdaylari) {
    const urlAnahtari = ilanAnahtari(b.kaynak, b.sirketId, undefined, b.url);
    const anahtar = gorulenIlan.has(b.anahtar) ? b.anahtar : ilanUrlAnahtarlari.get(urlAnahtari) ?? b.anahtar;
    const onceki = basvurular.get(anahtar);
    if (onceki !== undefined) sonuc.yinelenen += 1;
    // Gönderim beyanı sonraki satırla geri alınmaz.
    if (onceki?.durum === 'gonderildi') continue;
    basvurular.delete(anahtar);
    basvurular.set(anahtar, { ...b, anahtar });
  }
  sonuc.basvurular = [...basvurular.values()];
  return sonuc;
}

// Adı `id`/`no` ile biten (uiID, pid, gh_jid, ilanNo) kısa kimlik parametreleri ilanı ayırır; oturum kimliği tutulmaz.
const ILAN_SORGU_ANAHTARI = /(id|no)$/i;
const OTURUM_ANAHTARI = /^(sid|sessionid|session_id|jsessionid|phpsessid)$/i;
const ILAN_SORGU_DEGERI = /^[A-Za-z0-9_-]{1,64}$/;

function gorulenAdres(ham: string): string | null {
  const t = ham.trim();
  if (t === '' || /[\r\n]/.test(t)) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return null;
    const sorgu = new URLSearchParams();
    for (const [ad, deger] of u.searchParams) {
      if (ILAN_SORGU_ANAHTARI.test(ad) && !OTURUM_ANAHTARI.test(ad) && ILAN_SORGU_DEGERI.test(deger)) sorgu.append(ad, deger);
    }
    u.search = sorgu.toString();
    const adres = urlNormallestir(u);
    return adres.length <= ILAN_URL_AZAMI ? adres : null;
  } catch {
    return null;
  }
}

/** `gorulenler.txt` içeriğine yeni normalleştirilmiş adresleri tekil olarak ekler; sınırı aşarsa en eskileri atar. */
export function gorulenSatirlari(mevcut: string, yeniUrller: readonly string[], sinir = GORULEN_VARSAYILAN_SINIR): string {
  const ust = Math.floor(sinir);
  if (ust <= 0) return '';

  const sirali: string[] = [];
  const gorulen = new Set<string>();
  const ekle = (ham: string): void => {
    const norm = gorulenAdres(ham);
    if (norm === null || gorulen.has(norm)) return;
    gorulen.add(norm);
    sirali.push(norm);
  };

  for (const satir of mevcut.replace(/\r\n?/g, '\n').split('\n')) ekle(satir);
  for (const url of yeniUrller) ekle(url);

  if (sirali.length === 0) return '';
  const kirpilmis = sirali.length > ust ? sirali.slice(-ust) : sirali;
  return `${kirpilmis.join('\n')}\n`;
}

async function lstatVarsa(yol: string) {
  try { return await lstat(yol); } catch (hata) {
    if ((hata as NodeJS.ErrnoException).code !== 'ENOENT') throw hata;
    return null;
  }
}

export async function taramaDizini(kok: string, taramaId: string, olustur = false): Promise<string | null> {
  let yol = await realpath(kok);
  for (const ad of ['tarama', taramaId]) {
    yol = join(yol, ad);
    let bilgi = await lstatVarsa(yol);
    if (bilgi === null && olustur) {
      try { await mkdir(yol, { mode: 0o700 }); } catch (hata) {
        if ((hata as NodeJS.ErrnoException).code !== 'EEXIST') throw hata;
      }
      bilgi = await lstat(yol);
    }
    if (bilgi === null) return null;
    if (!bilgi.isDirectory() || await realpath(yol) !== yol) throw new Error('Güvenli tarama dizini bulunamadı');
  }
  return yol;
}

/** Bağ izlemez, sınırın bir bayt ötesini kesimi saptamak için okur. */
export async function sinirliOku(yol: string, sinir: number): Promise<string | null> {
  let dosya;
  try {
    dosya = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    if (!(await dosya.stat()).isFile()) return null;
    const tampon = Buffer.alloc(sinir + 1);
    let toplam = 0;
    while (toplam < tampon.length) {
      const { bytesRead } = await dosya.read(tampon, toplam, tampon.length - toplam, toplam);
      if (bytesRead === 0) break;
      toplam += bytesRead;
    }
    return tampon.subarray(0, toplam).toString('utf8');
  } finally {
    await dosya.close();
  }
}

/** Hedef bir bağsa yalnız bağın yerini alır. */
export async function atomikYaz(yol: string, icerik: string): Promise<void> {
  const gecici = `${yol}.${randomUUID()}.tmp`;
  try {
    await writeFile(gecici, icerik, { mode: 0o600, flag: 'wx' });
    await rename(gecici, yol);
  } catch (hata) {
    await rm(gecici, { force: true });
    throw hata;
  }
}
