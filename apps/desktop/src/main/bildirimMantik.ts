// Mac bildirimi — Electron'suz saf mantık (v4 §27.0 "Mac kanalı", §28.4): çerçeve doğrulama,
// metin üretimi, tek-yanıt ve tekilleştirme, eylem düğmesi yoksa yedek mini pencere, sonuç kuyruğu.
// Electron'a dokunan kısım `bildirim.ts`'tedir; burada yalnız `BildirimKapisi` arayüzü vardır.
import { MacCercevesiSemasi, type MacBildirimYuku, type MacEylem, type MacSonucParams } from '@ofis/contracts';

// Başlık nötr: kayıt modu main'de doğrulanmadan gösterilebilir, kurum adı taşımaz (bulgu 4).
export const BILDIRIM_BASLIGI = 'Ofis';
export const DENEME_METNI = 'Ofis deneme bildirimi';
/** Yedek pencerenin tek gezinme şeması: düğmeler bu URL'lere bağlanır, main yakalar (preload/JS yok). */
export const EYLEM_SEMASI = 'ofis-eylem:';

const EYLEM_ETIKETLERI: Readonly<Record<MacEylem, string>> = { aldim: 'Aldım', ertele: 'Ertele' };
const DILIM_ETIKETLERI: Readonly<Record<NonNullable<MacBildirimYuku['dilim']>, string>> = {
  sabah: 'Sabah',
  ogle: 'Öğle',
  aksam: 'Akşam',
  gece: 'Gece',
  ek1: 'Ek 1',
  ek2: 'Ek 2',
  ek3: 'Ek 3',
  ek4: 'Ek 4',
};
const TUR_ETIKETLERI: Readonly<Record<MacBildirimYuku['tur'], string>> = {
  hatirlatma: 'Hatırlatma',
  vade: 'Vade',
  deneme: DENEME_METNI,
  pin_kilidi: 'Telefon PIN’i kilitlendi · 15 dk',
  onay_bekliyor: 'Onay bekliyor',
  gorev_bitti: 'Bir görev bitti',
};

export interface YerelGirdi {
  readonly baslik: string;
  readonly govde: string;
  readonly eylemler: readonly { readonly id: MacEylem; readonly etiket: string }[];
}

export interface YerelOlaylar {
  gosterildi(): void;
  /** Bildirimin gövdesine tıklandı (eylem düğmesine değil). */
  tiklandi(): void;
  eylem(id: MacEylem): void;
  /** Bildirim gösterilemedi (izin yok, odak modu, sistem hatası). */
  basarisiz(): void;
}

export interface MiniOlaylar {
  eylem(id: MacEylem): void;
}

export interface Kapatilabilir {
  kapat(): void;
}

export interface BildirimKapisi {
  /** `eylemDugmesi`: yerel bildirim eylem düğmesi taşıyabilir (macOS). */
  destek(): { readonly bildirim: boolean; readonly eylemDugmesi: boolean };
  yerelGoster(girdi: YerelGirdi, olaylar: YerelOlaylar): Kapatilabilir;
  /** Ekran kaydına girmeyen, küçük, yalnız "Aldım / Ertele" yedek penceresi. */
  miniPencere(girdi: YerelGirdi, olaylar: MiniOlaylar): Kapatilabilir;
}

export interface YoneticiSecenekleri {
  kapi: BildirimKapisi;
  /** `bildirim.macSonuc` çağrısı; başarısızsa reddetmeli (sonuç kuyruğa alınır, bağlanınca yeniden denenir). */
  sonucGonder: (p: MacSonucParams) => Promise<void>;
  gunluk?: (mesaj: string) => void;
}

/** Gövde metni: varsayılan nötr; ad yalnız host'un gönderdiği yerel yükte gelir. */
export function bildirimMetni(yuk: MacBildirimYuku): string {
  const taban = TUR_ETIKETLERI[yuk.tur];
  const dilimli = yuk.dilim === undefined || yuk.tur === 'deneme' ? taban : `${taban} · ${DILIM_ETIKETLERI[yuk.dilim]}`;
  return yuk.ad === undefined ? dilimli : `${dilimli}\n${yuk.ad}`;
}

export function yerelGirdi(yuk: MacBildirimYuku): YerelGirdi {
  return {
    baslik: BILDIRIM_BASLIGI,
    govde: bildirimMetni(yuk),
    eylemler: yuk.eylemler.map((id) => ({ id, etiket: EYLEM_ETIKETLERI[id] })),
  };
}

function kacir(metin: string): string {
  return metin.replace(/[&<>"']/g, (k) => `&#${k.charCodeAt(0)};`);
}

/** Yedek pencerenin HTML'i: betiksiz, harici kaynaksız; düğmeler `ofis-eylem://<id>` bağlantısıdır. */
export function miniPencereHtml(g: YerelGirdi, anahtar?: string): string {
  // `anahtar` (rastgele, pencere başına): `protocol.handle` yolunda hangi pencerenin düğmesi olduğunu ayırır.
  const son = anahtar === undefined ? '' : `/${kacir(anahtar)}`;
  const dugmeler = g.eylemler
    .map((e) => `<a class="d" href="${EYLEM_SEMASI}//${e.id}${son}">${kacir(e.etiket)}</a>`)
    .join('');
  const govde = kacir(g.govde).replace(/\n/g, '<br>');
  return (
    '<!doctype html><html lang="tr"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    `<title>${kacir(g.baslik)}</title><style>` +
    'body{margin:0;padding:14px;font:13px -apple-system,system-ui,sans-serif;background:#1b1e24;color:#e8eaee;-webkit-user-select:none}' +
    '.b{font-weight:600;margin:0 0 4px}.g{margin:0 0 12px;color:#b8bec8}' +
    '.d{display:inline-block;margin-right:8px;padding:6px 14px;border-radius:6px;background:#3b82f6;color:#fff;text-decoration:none}' +
    '.d+.d{background:#3a3f48}' +
    `</style></head><body><p class="b">${kacir(g.baslik)}</p><p class="g">${govde}</p>${dugmeler}</body></html>`
  );
}

/** `ofis-eylem://aldim` → `aldim`. Başka her URL (yol, sorgu, şema) null. */
export function eylemUrlCoz(url: string): MacEylem | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== EYLEM_SEMASI || u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '') return null;
  if (u.pathname !== '' && u.pathname !== '/') return null;
  return u.hostname === 'aldim' || u.hostname === 'ertele' ? u.hostname : null;
}

interface Giris {
  yuk: MacBildirimYuku;
  girdi: YerelGirdi;
  yerel: Kapatilabilir | null;
  mini: Kapatilabilir | null;
  gosterildiBildirildi: boolean;
  /** Yanıtlandı ya da host kapattı: sonraki hiçbir olay işlenmez. */
  bitti: boolean;
}

const EN_COK_GIRIS = 200;
const EN_COK_BEKLEYEN_SONUC = 50;

export class MacBildirimYoneticisi {
  readonly #kapi: BildirimKapisi;
  readonly #sonucGonder: (p: MacSonucParams) => Promise<void>;
  readonly #gunluk: (mesaj: string) => void;
  readonly #girisler = new Map<string, Giris>();
  #bekleyenSonuclar: MacSonucParams[] = [];

  constructor(sec: YoneticiSecenekleri) {
    this.#kapi = sec.kapi;
    this.#sonucGonder = sec.sonucGonder;
    this.#gunluk = sec.gunluk ?? (() => undefined);
  }

  /** Host çerçevesini işler. Tanınmayan/şemaya uymayan çerçeve sessizce düşer (renderer'a gitmez). */
  cerceveAl(ham: unknown): void {
    const c = MacCercevesiSemasi.safeParse(ham);
    if (!c.success) return;
    if (c.data.tur === 'bildirim.mac') this.#goster(c.data.yuk);
    else this.#kapat(c.data.yuk.outboxId);
  }

  /** Host'a (yeniden) bağlanınca: kuyruktaki sonuçları gönderir. */
  baglandi(): void {
    const kuyruk = this.#bekleyenSonuclar;
    this.#bekleyenSonuclar = [];
    for (const p of kuyruk) this.#sonuc(p);
  }

  /** Kayıt modu açılışı ve çıkışta: gösterilen tüm bildirimleri kapatır; yeniden gösterime açık bırakır. */
  hepsiniKapat(): void {
    for (const kimlik of [...this.#girisler.keys()]) this.#kapat(kimlik, true);
  }

  get bekleyenSonucSayisi(): number {
    return this.#bekleyenSonuclar.length;
  }

  #goster(yuk: MacBildirimYuku): void {
    if (this.#girisler.has(yuk.outboxId)) return; // idempotent: aynı kimlik bir kez gösterilir
    if (this.#girisler.size >= EN_COK_GIRIS) {
      const eski = this.#girisler.keys().next();
      if (!eski.done) this.#kapat(eski.value, true);
    }
    const giris: Giris = {
      yuk,
      girdi: yerelGirdi(yuk),
      yerel: null,
      mini: null,
      gosterildiBildirildi: false,
      bitti: false,
    };
    this.#girisler.set(yuk.outboxId, giris);
    const d = this.#kapi.destek();
    if (!d.bildirim) {
      this.#miniAc(giris);
      return;
    }
    // Eylem düğmesi desteklenmiyorsa girdiden düşer; eylem bildirime tıklayınca yedek pencerede verilir.
    const girdi: YerelGirdi = d.eylemDugmesi ? giris.girdi : { ...giris.girdi, eylemler: [] };
    try {
      giris.yerel = this.#kapi.yerelGoster(girdi, {
        gosterildi: () => this.#gosterildi(giris),
        tiklandi: () => {
          if (!giris.bitti && giris.girdi.eylemler.length > 0) this.#miniAc(giris);
        },
        eylem: (id) => this.#yanit(giris, id),
        basarisiz: () => {
          if (giris.bitti) return;
          this.#gunluk(`bildirim gösterilemedi (${yuk.outboxId}); yedek pencereye geçiliyor`);
          giris.yerel = null;
          this.#miniAc(giris);
        },
      });
    } catch {
      giris.yerel = null;
      this.#miniAc(giris);
    }
  }

  #miniAc(giris: Giris): void {
    // Eylemsiz bildirim için yedek pencere anlamsızdır; yerel bildirim de yoksa gösterildi sayılmaz.
    if (giris.bitti || giris.mini !== null || giris.girdi.eylemler.length === 0) return;
    try {
      giris.mini = this.#kapi.miniPencere(giris.girdi, { eylem: (id) => this.#yanit(giris, id) });
    } catch {
      giris.mini = null;
      this.#gunluk(`yedek pencere açılamadı (${giris.yuk.outboxId})`);
      return;
    }
    this.#gosterildi(giris);
  }

  #gosterildi(giris: Giris): void {
    if (giris.bitti || giris.gosterildiBildirildi) return;
    giris.gosterildiBildirildi = true;
    this.#sonuc({ outboxId: giris.yuk.outboxId, gosterildi: true });
  }

  #yanit(giris: Giris, id: MacEylem): void {
    if (giris.bitti || !giris.yuk.eylemler.includes(id)) return;
    this.#gosterildi(giris); // sıra: önce gosterildi, sonra yanit
    giris.bitti = true;
    this.#kapatGiris(giris);
    this.#sonuc({ outboxId: giris.yuk.outboxId, yanit: id });
  }

  #kapat(outboxId: string, sonucsuz = false): void {
    const giris = this.#girisler.get(outboxId);
    if (giris === undefined) return;
    giris.bitti = true;
    this.#kapatGiris(giris);
    if (sonucsuz) this.#girisler.delete(outboxId);
  }

  #kapatGiris(giris: Giris): void {
    for (const k of [giris.yerel, giris.mini]) {
      try {
        k?.kapat();
      } catch {
        // kapatma hatası akışı bozmaz
      }
    }
    giris.yerel = null;
    giris.mini = null;
  }

  #sonuc(p: MacSonucParams): void {
    this.#sonucGonder(p).catch(() => {
      this.#gunluk(`macSonuc gönderilemedi (${p.outboxId}); bağlanınca yeniden denenecek`);
      if (this.#bekleyenSonuclar.length >= EN_COK_BEKLEYEN_SONUC) this.#bekleyenSonuclar.shift();
      this.#bekleyenSonuclar.push(p);
    });
  }
}
