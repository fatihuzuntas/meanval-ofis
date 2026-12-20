// Telegram PIN oturumlu tam yetki (K3, kullanıcının 23 Kas 2026 kararı). Oturumsuz yolun kuralları
// komut.ts + baslat/uzaktanKomut.ts'tedir. Oturum açıkken: serbest metin masaüstü "Genel müdür
// karar versin" yoluyla GM'e görev olur, `/calistir` beyaz liste şartsız masaüstüyle aynı yoldan
// başlar. Oturum kuralları (süre, kilit) OturumKapisi'nin içindedir. PIN hiçbir yanıta/loga girmez.
import {
  GmPlanlaParamsSemasi, redact, type GmSonucu, type OfisYaml, type Olay,
} from '@ofis/contracts';
import type { CalistirServisi } from '../calistir/servis.js';
import { CalistirHatasi } from '../calistir/yonetici.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import { saatMetni } from './durumSablonu.js';
import type { TelegramInlineKeyboardMarkup } from './istemci.js';

export type GirisSonucu =
  | { tur: 'acildi'; bitis: number }
  | { tur: 'yanlis'; kalan: number }
  | { tur: 'kilitli'; kilitBitis: number }
  | { tur: 'pin_yok' };

export interface OturumKapisi {
  giris(pin: string): Promise<GirisSonucu>;
  cikis(): void;
  /** Açık mı; açıksa ve dokun !== false ise boşta sayacını yeniler. */
  acikMi(dokun?: boolean): boolean;
  durum(): { durum: 'acik' | 'kapali' | 'kilitli'; bitis: number | null };
}

const BOT_ADI = '(?:@[A-Za-z0-9_]{5,64})?';
const KIMLIK = '[A-Za-z0-9][A-Za-z0-9._-]{0,99}';
// Telefon klavyesi baş harfi büyütebilir (/Giris, /GİRİŞ): aile tr küçük harfle denetlenir.
const GIRIS_AILESI = /^\/g[iı]r[iı][sş]/u;
const GIRIS = new RegExp(`^/g[iı]r[iı][sş]${BOT_ADI} ([0-9]{4,12})$`, 'u');
const CIKIS = new RegExp(`^/(?:cikis|çıkış)${BOT_ADI}$`, 'u');
const DURUM = new RegExp(`^/durum${BOT_ADI}$`, 'u');
const CALISTIR = new RegExp(`^/(?:çalıştır|calistir)${BOT_ADI} (${KIMLIK})(?: (${KIMLIK}))?$`, 'u');
/** Komutlarda: kontrol, görünmez biçim ve satır sonu (komut.ts GIZLI ile aynı). */
const GIZLI = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
/** Serbest metinde satır sonu ve sekme serbest; diğer kontrol/biçim karakterleri reddedilir. */
const GIZLI_SERBEST = /(?![\t\n\r])\p{Cc}|[\p{Cf}\u2028\u2029]/u;
const EN_UZUN = 200;
const SERBEST_EN_UZUN = 4000;

export type YetkiliAyrisim =
  | { tur: 'giris'; pin: string }
  | { tur: 'giris_bozuk' }
  | { tur: 'cikis' }
  | { tur: 'durum' }
  | { tur: 'calistir'; projeId: string; profilId?: string }
  | { tur: 'serbest'; metin: string }
  | { tur: 'serbest_gizli' }
  | { tur: 'yok' };

/** PIN taşıyabilecek `/giris` ailesi (büyük/küçük harf ve Türkçe harf duyarsız). */
export function girisAilesiMi(metin: unknown): boolean {
  return typeof metin === 'string' && GIRIS_AILESI.test(metin.trimStart().normalize('NFC').toLocaleLowerCase('tr'));
}

/** Oturumlu komutları katı ayrıştırır; `yok` oturumsuz ayrıştırıcıya (komutAyristir) kalır. */
export function yetkiliAyristir(metin: unknown): YetkiliAyrisim {
  if (typeof metin !== 'string') return { tur: 'yok' };
  const kirpik = metin.trim();
  if (kirpik === '') return { tur: 'yok' };
  // Baştaki boşluk dahil `/giris` ile başlayan her mesaj PIN taşıyabilir: serbest metne düşmez.
  if (girisAilesiMi(metin)) {
    if (metin.length > EN_UZUN || GIZLI.test(metin)) return { tur: 'giris_bozuk' };
    const e = GIRIS.exec(metin.normalize('NFC').toLocaleLowerCase('tr'));
    return e?.[1] === undefined ? { tur: 'giris_bozuk' } : { tur: 'giris', pin: e[1] };
  }
  if (!kirpik.startsWith('/')) {
    if (GIZLI_SERBEST.test(metin)) return { tur: 'serbest_gizli' };
    return { tur: 'serbest', metin: kirpik.normalize('NFC').slice(0, SERBEST_EN_UZUN) };
  }
  if (!metin.startsWith('/') || metin.length > EN_UZUN || GIZLI.test(metin)) return { tur: 'yok' };
  const nfc = metin.normalize('NFC');
  if (CIKIS.test(nfc)) return { tur: 'cikis' };
  if (DURUM.test(nfc)) return { tur: 'durum' };
  const c = CALISTIR.exec(nfc);
  if (c?.[1] === undefined) return { tur: 'yok' };
  return c[2] === undefined ? { tur: 'calistir', projeId: c[1] } : { tur: 'calistir', projeId: c[1], profilId: c[2] };
}

export interface YetkiliYanit {
  metin: string;
  dugmeler?: TelegramInlineKeyboardMarkup;
  /** Yanıt gönderildikten sonra (ör. bekleyen kartlar). */
  sonra?: () => Promise<void>;
}

/** Komut işleyicinin (komut.ts) kullandığı port. */
export interface YetkiliKomutlar {
  acikMi(dokun?: boolean): boolean;
  giris(pin: string): Promise<YetkiliYanit>;
  cikis(): string;
  gorev(metin: string): Promise<YetkiliYanit>;
  calistir(projeId: string, profilId?: string): Promise<string>;
  /** Oturumlu durum; `sonra` bekleyen kartları yeniden gönderir. */
  durum(): YetkiliYanit;
}

export interface YetkiliServisler {
  oturum: OturumKapisi;
  gm: Pick<GmRouter, 'planla'>;
  calistir: Pick<CalistirServisi, 'profiller' | 'baslat'>;
}

/** Onay köprüsünün komutlara açtığı yüz (onayKoprusu.ts). */
export interface YetkiliKartlar {
  planDugmeleri(gorevId: string): TelegramInlineKeyboardMarkup | null;
  gorevIzle(gorevId: string): void;
  /** Jetonları ve gönderilmiş kart kümesini sıfırlar (giriş/çıkış). */
  sifirla(): void;
  bekleyenleriGonder(): Promise<void>;
}

export interface YetkiliKurulumu {
  bag: () => YetkiliServisler | null;
  etkin: () => OfisYaml | null;
  kayitModuAcik: () => boolean;
  olayYaz: (o: Olay) => void;
  kartlar: YetkiliKartlar;
  /** Oturumlu `/durum` metni (kayıt modunda eski şablon). */
  durumMetni: () => string;
  log: (s: string) => void;
  saat?: () => number;
}

export const HAZIR_DEGIL = 'Ofis henüz hazır değil.';
const EN_COK_METIN = 3500;

const KAPALI_NEDENI: Record<Extract<GmSonucu, { tur: 'gm_kapali' }>['neden'], string> = {
  hesap_yok: 'Genel müdür için Claude hesabı yok.',
  limitli: 'Genel müdürün hesabı limitte.',
  ofis_dur: 'Haftalık kullanım ofisDur eşiğinin üstünde; genel müdür bekliyor.',
  gunluk_tavan: 'Günlük tavan aşıldı; genel müdür bekliyor.',
  saglayici_yok: 'Genel müdürün sağlayıcısı kullanılamıyor.',
};

const CALISTIR_HATASI: Record<string, string> = {
  zaten_calisiyor: 'Zaten çalışıyor.',
  bulunamadi: 'Proje ya da profil bulunamadı.',
  gecersiz_cwd: 'Proje klasörü geçersiz.',
  sahiplik_dogrulanamadi: 'Süreç sahipliği doğrulanamadı.',
  plan_degisti: 'Başlatma planı değişti; yeniden dene.',
  hedef_bilinmiyor: 'Başlatma hedefi bilinmiyor.',
};

/** Giden metin: sır redaksiyonu + Telegram sınırı. */
export function temizMetin(s: string, sinir = EN_COK_METIN): string {
  return redact(s).slice(0, sinir);
}

export function kisaKimlik(id: string): string {
  return id.slice(0, 8);
}

function eslenenProfil(veri: OfisYaml | null, projeId: string): string | undefined {
  const eslem = veri?.telegram?.uzaktanCalistir;
  const p = eslem !== undefined && Object.hasOwn(eslem, projeId) ? eslem[projeId] : undefined;
  return typeof p === 'string' ? p : undefined;
}

export function yetkiliKomutlarKur(k: YetkiliKurulumu): YetkiliKomutlar {
  const saat = k.saat ?? Date.now;
  const kayit = (): boolean => k.kayitModuAcik();

  function gmYaniti(s: GmSonucu): YetkiliYanit {
    if (s.tur === 'gm_kapali') return { metin: KAPALI_NEDENI[s.neden] };
    if (s.tur === 'desteklenmiyor') return { metin: kayit() ? 'Bu iş desteklenmiyor.' : `Bu iş desteklenmiyor: ${s.gerekce}` };
    if (s.tur === 'kullanici') {
      return { metin: kayit() || s.hatalar.length === 0 ? 'Plan oluşturulamadı.' : ['Plan oluşturulamadı.', ...s.hatalar.slice(0, 5)].join('\n') };
    }
    k.kartlar.gorevIzle(s.gorevId);
    const bekliyor = s.durum === 'plan_bekliyor';
    if (kayit()) return { metin: 'Görev oluşturuldu.' };
    const satirlar = [`Görev ${kisaKimlik(s.gorevId)} oluşturuldu.`];
    if (s.ozet !== null && s.ozet !== '') satirlar.push(s.ozet);
    satirlar.push(`Adım: ${s.adimlar.length} (${s.adimlar.map(a => a.calisanId).join(' → ')})`);
    const dugmeler = bekliyor ? k.kartlar.planDugmeleri(s.gorevId) : null;
    if (bekliyor) satirlar.push(dugmeler === null ? 'Plan onayı bekliyor (masaüstünde).' : 'Plan onayı bekliyor.');
    return { metin: temizMetin(satirlar.join('\n')), ...(dugmeler === null ? {} : { dugmeler }) };
  }

  // Kilit masaüstünde iz bırakır (olay akışı + host logu); PIN içermez.
  function kilitBildir(kilitBitis: number): void {
    k.log('telegram PIN kilidi: çok fazla yanlış deneme');
    try {
      k.olayYaz({ type: 'telegram.komut', ts: saat(), komut: 'giris', durum: 'kilitlendi', kilitBitis });
    } catch {
      k.log('telegram kilit olayı yazılamadı');
    }
  }

  return {
    acikMi: (dokun) => k.bag()?.oturum.acikMi(dokun) ?? false,

    async giris(pin) {
      const b = k.bag();
      if (b === null) return { metin: HAZIR_DEGIL };
      let s: GirisSonucu;
      try {
        s = await b.oturum.giris(pin);
      } catch {
        // Hata metni PIN içerebilir: loga yalnız sabit satır.
        k.log('telegram giriş denetlenemedi');
        return { metin: 'Giriş denetlenemedi; yeniden dene.' };
      }
      switch (s.tur) {
        case 'acildi':
          k.kartlar.sifirla();
          return {
            metin: 'Oturum açıldı. Boşta 12 saat, en çok 24 saat açık kalır. /cikis ile kapat.',
            sonra: () => k.kartlar.bekleyenleriGonder(),
          };
        case 'yanlis':
          return { metin: `PIN yanlış. Kalan deneme: ${s.kalan}.` };
        case 'kilitli':
          kilitBildir(s.kilitBitis);
          return { metin: `Çok fazla yanlış deneme; ${saatMetni(s.kilitBitis)}'e kadar kilitli.` };
        case 'pin_yok':
          return { metin: 'PIN belirlenmemiş. Masaüstünde Bağlantılar ekranından belirle.' };
      }
    },

    cikis() {
      const b = k.bag();
      if (b === null) return HAZIR_DEGIL;
      b.oturum.cikis();
      k.kartlar.sifirla();
      return 'Oturum kapatıldı.';
    },

    async gorev(metin) {
      const b = k.bag();
      if (b === null) return { metin: HAZIR_DEGIL };
      // Masaüstü composer'ın "Genel müdür karar versin" isteğiyle aynı: yalnız prompt.
      const p = GmPlanlaParamsSemasi.safeParse({ prompt: metin });
      if (!p.success) return { metin: 'Mesaj geçersiz.' };
      try {
        return gmYaniti(await b.gm.planla(p.data));
      } catch (hata) {
        const kod = typeof (hata as { kod?: unknown }).kod === 'string' ? (hata as { kod: string }).kod : null;
        k.log(`telegram görev oluşturulamadı${kod === null ? '' : ` (${kod})`}`);
        return { metin: kod === null || kayit() ? 'Görev oluşturulamadı.' : temizMetin(`Görev oluşturulamadı (${kod}).`) };
      }
    },

    async calistir(projeId, profilId) {
      const b = k.bag();
      if (b === null) return HAZIR_DEGIL;
      const veri = k.etkin();
      const projeler = veri?.projeler;
      if (projeler === undefined || !Object.hasOwn(projeler, projeId)) return 'Bilinmeyen proje.';
      let profil = profilId ?? eslenenProfil(veri, projeId);
      try {
        if (profil === undefined) {
          const liste = (await b.calistir.profiller(projeId)).profiller.map(p => p.id);
          if (liste.length === 0) return 'Bu projede çalıştırma profili yok.';
          if (liste.length > 1) {
            const sec = 'Profil seç: /calistir <proje> <profil>';
            return kayit() ? sec : temizMetin(`${sec}\nProfiller: ${liste.slice(0, 20).join(', ')}`);
          }
          profil = liste[0];
          if (profil === undefined) return 'Bu projede çalıştırma profili yok.';
        }
        // Masaüstüyle aynı yol: üçüncü parametre (uzaktan doğrulama) yok.
        await b.calistir.baslat(projeId, profil);
      } catch (hata) {
        if (hata instanceof CalistirHatasi) return CALISTIR_HATASI[hata.kod] ?? 'Başlatılamadı.';
        return 'Başlatılamadı.';
      }
      try {
        k.olayYaz({ type: 'telegram.komut', ts: saat(), komut: 'calistir', projeId, profilId: profil, durum: 'baslatildi' });
      } catch {
        k.log('telegram komut olayı yazılamadı');
      }
      return kayit() ? 'Başlatıldı.' : temizMetin(`Başlatıldı: ${projeId} (${profil}).`);
    },

    durum: () => ({ metin: temizMetin(k.durumMetni()), sonra: () => k.kartlar.bekleyenleriGonder() }),
  };
}
