// Akış girdili Claude koşusunun tur muhasebesi (spike 09 §11.4): her kullanıcı mesajı ayrı tur ve ayrı result açar.
// Koşu sonu = kabul edilen mesaj sayısı kadar result. Mesaj sürmekte olan tura katlanırsa (fold) result gelmez;
// ara result'tan sonra akış boşta kalırsa girdi kapanır, CLI kalan kuyruğu işleyip çıkar, son ara result raporlanır.
// RC kipinde (spike 12) claude.ai komutu uuid'li `command_lifecycle` ile gelir. Boştayken `started` olan komut uzak turdur:
// sayılmaz, raporu değiştirmez, maliyeti eklenir. Yerel tur sürerken `started` olan komut o tura katlanır (yerel kalır).
// Uzak komut görülünce boşta bekleme, ancak kabul edilen yerel mesajların sonuçları tamamlanınca başlar.
import type { KosuOlayiGovdesi } from '@ofis/contracts';
import type { GirdiKuyrugu } from './girdi.js';
import { farkTabanliMi, kullanimBirlestir, maliyetFarkMi } from './kullanim.js';
import { KESILDI_METNI, type ClaudeOlayEsleyici } from './olay.js';
import type { ClaudeSorgu } from './sdk.js';
import { sinyalleBekle } from './surec.js';

type KomutDurumu = 'queued' | 'started' | 'completed' | 'cancelled' | 'discarded' | 'refused';
type HataOlayi = Extract<KosuOlayiGovdesi, { type: 'error' }>;
type KullanimOlayi = Extract<KosuOlayiGovdesi, { type: 'usage' }>;

export interface AkisBaglami {
  isle(o: KosuOlayiGovdesi): void;
  /** Yeni tur: önceki turun hatası ve sorusu son `done`'a sızmaz. */
  turSifirla(): void;
  /** Yönlendirme turu taze zaman aşımı alır. */
  sureYenile(): void;
  /** Kesilen turun açık onay kartları izinsiz kapanır. */
  onaylariKapat(): void;
  /** RC boşluğu doldu: döngü CLI çıkışını beklemeden biter, ardından `akisBitti()` çağrılır. */
  bostaBitir(): void;
  /** RC boşluğunda sert zaman aşımı duraklar. */
  bostaBekle(bekliyor: boolean): void;
}

/** Ara result'tan sonra yeni tur bu süre içinde başlamazsa mesaj katlanmış sayılır. */
export const BOSTA_BEKLEME_MS = 10_000;
/** RC kipinde son result'tan sonra claude.ai'den yeni tur beklenen süre. */
export const UZAK_BOSTA_MS = 600_000;
const UZAK_DEVAM = "claude.ai'den devam";
const KOMUT_DURUMLARI: ReadonlySet<string> = new Set(['queued', 'started', 'completed', 'cancelled', 'discarded', 'refused']);

/** Uzak komut yaşam döngüsü çerçevesi; yerel girdiler uuid'sizdir, bu yüzden her çerçeve uzak komuttur. */
function komutCercevesi(m: Record<string, unknown> | undefined): { uuid: string; durum: KomutDurumu } | undefined {
  const tur = m?.type === 'command_lifecycle' || (m?.type === 'system' && m.subtype === 'command_lifecycle');
  const uuid = m?.command_uuid;
  const durum = m?.state;
  if (!tur || typeof uuid !== 'string' || uuid === '' || typeof durum !== 'string' || !KOMUT_DURUMLARI.has(durum)) return undefined;
  return { uuid, durum: durum as KomutDurumu };
}

export class AkisTurlari {
  #kesme = false;
  #kesmeNo = 0;
  #sonuclananYerel = 0;
  #araSonuc = false;
  #yeniTur = false;
  #ertelenen: KosuOlayiGovdesi | undefined;
  #birikim: KullanimOlayi | undefined;
  #bosta: NodeJS.Timeout | undefined;
  // RC kipi: turu boştayken açan uzak komut, uzak sayaç, son uzak rapor.
  readonly #bekleyenUzak = new Set<string>();
  #uzakTur: string | undefined;
  #gecikenUzakSonuc = false;
  #uzakGoruldu = false;
  #turHatasi: HataOlayi | undefined;
  /** Tur açık: ilk yerel mesajın turu baştan sürer; init, boştaki `started` ya da kabul edilen girdi açar, result kapatır. */
  #turSuruyor = true;
  #uzakSayac: NodeJS.Timeout | undefined;
  #uzakBitti = false;
  #uzakRapor: string | undefined;

  constructor(
    private readonly g: GirdiKuyrugu,
    private readonly e: ClaudeOlayEsleyici,
    private readonly b: AkisBaglami,
    private readonly sinyal: AbortSignal,
    private readonly beklemeMs = BOSTA_BEKLEME_MS,
    /** Tanımlıysa RC açık: uzak komut görüldükten sonra son result'tan bu süre boşta kalınca koşu biter. */
    private readonly uzakBostaMs?: number,
  ) {}

  /** Boşta bekleme kipi: RC açık ve en az bir uzak komut görüldü; görülmedikçe yerel kural aynen geçer. */
  get #rc(): boolean {
    return this.uzakBostaMs !== undefined && this.#uzakGoruldu;
  }

  get #yerelBekliyor(): boolean {
    return this.#sonuclananYerel < this.g.eklenen;
  }

  /** Kesilen tur result ya da uzak terminal çerçevesiyle kapanana dek yeni mesaj alınmaz. */
  get mesgul(): boolean {
    return this.#kesme;
  }

  /** Her SDK mesajında: boşta sayacı durur; ara result'tan sonraki init yeni turun başladığını gösterir. */
  mesaj(m: Record<string, unknown> | undefined): void {
    const init = m?.type === 'system' && m.subtype === 'init';
    const komut = this.uzakBostaMs === undefined ? undefined : komutCercevesi(m);
    if (komut !== undefined) this.#komutIzle(komut.uuid, komut.durum);
    // assistant/user turu açmaz (result sonrası başıboş çerçeve turu açık bırakmasın); açık turu sürdürür.
    if (init) {
      this.#turSuruyor = true;
      this.#turHatasi = undefined;
      this.#gecikenUzakSonuc = false;
    }
    if (!this.#rc) {
      this.#bostaDurdur();
      if (this.#araSonuc && init) this.#yeniTur = true;
      return;
    }
    // Katlanma sayacı RC kipinde kullanılmaz; kipe geçişte kurulu kalmasın.
    this.#bostaDurdur();
    // Tur sürerken sayaç yok; boştayken sıraya giren uzak komut boşluğu baştan başlatır, `completed` bozmaz.
    this.#uzakGuncelle(komut?.durum === 'queued');
  }

  /** Asistan hatası result olaylarında yinelenmez; yerel turun sonucu için sakla. */
  asistanHatasiniBeklet(olay: KosuOlayiGovdesi): boolean {
    if (this.uzakBostaMs === undefined || olay.type !== 'error') return false;
    if (this.#turSuruyor && this.#uzakTur === undefined && !this.#gecikenUzakSonuc) this.#turHatasi = olay;
    return true;
  }

  /** Result taşıyan mesajın olayları; true → koşu bitti, son olay işlendi. */
  sonuc(olaylar: readonly KosuOlayiGovdesi[], m: Record<string, unknown> | undefined): boolean {
    const gecikenUzak = this.#gecikenUzakSonuc;
    const uzak = this.#rc && this.#uzakTur !== undefined;
    if (gecikenUzak) {
      this.#gecikenUzakSonuc = false;
      // Eşleme, yerel kesmenin bildirim bayrağını tüketmiş olabilir.
      this.e.kesmeBildirimi = this.#kesme;
    } else {
      this.#turSuruyor = false;
      this.#uzakTur = undefined;
      if (!uzak) this.#sonuclananYerel += 1;
    }
    const tokenFark = m !== undefined && farkTabanliMi(m);
    const maliyetFark = m !== undefined && maliyetFarkMi(m);
    let son: KosuOlayiGovdesi | undefined;
    for (const o of olaylar) {
      if (o.type === 'usage') this.b.isle(this.#birikim = kullanimBirlestir(this.#birikim, o, tokenFark, maliyetFark));
      else if (gecikenUzak) continue;
      else if (o.type === 'done' || o.type === 'error') son = o;
      else this.b.isle(o);
    }
    if (gecikenUzak) return false;
    if (!uzak) {
      son ??= this.#turHatasi;
      this.#turHatasi = undefined;
    }
    if (this.#kesme) {
      // Kesme tur bittikten sonra ulaştıysa başarılı ya da hatalı result da kesilen tur sayılır; yönlendirme verilir.
      if (!olaylar.some(o => o.type === 'bilgi' && o.tur === 'kesildi')) {
        this.b.isle({ type: 'bilgi', tur: 'kesildi', metin: KESILDI_METNI });
      }
      this.#kesmeBitir();
      if (uzak) this.b.turSifirla();
      else this.#ara(son?.type === 'error' ? son : undefined);
      this.#yonlendirmeyiBirak();
      this.#bostaKur();
      return false;
    }
    if (uzak) {
      // claude.ai turu (Stop dahil) koşuyu düşürmez; yalnız son metni rapora eklenir.
      if (son?.type === 'done') this.#uzakRapor = son.rapor;
      this.b.turSifirla();
      this.#bostaKur();
      return false;
    }
    // Yerel hata varsa kuyruktaki uzak komutlara da çalışma fırsatı ver.
    if (!this.#yerelBekliyor && (!this.#rc || (son?.type === 'error' && this.#bekleyenUzak.size === 0))) {
      this.g.kapat();
      if (son !== undefined) this.b.isle(son);
      return true;
    }
    this.#ara(son);
    this.#bostaKur();
    return false;
  }

  /** Akış son result'sız kapandı: yeni tur başlamadıysa (katlanmış mesaj) son ara result raporlanır. */
  akisBitti(): boolean {
    if (this.#rc) return this.#uzakSonu();
    if (this.#turHatasi !== undefined) {
      this.b.isle(this.#turHatasi);
      return true;
    }
    if (!this.#araSonuc || this.#yeniTur || this.#ertelenen === undefined) return false;
    this.b.isle(this.#ertelenen);
    return true;
  }

  /** Zaman aşımında elde kalan son ara rapor (olay yayılmaz). */
  get ertelenenRapor(): string | undefined {
    return this.#ertelenen?.type === 'done' ? this.#ertelenen.rapor : undefined;
  }

  mesajGonder(metin: string): 'iletildi' | 'kapali' {
    if (this.#kesme) return 'kapali';
    const sonuc = this.g.ekle(metin);
    if (sonuc === 'iletildi' && this.#rc && !this.#turSuruyor) {
      // Boşluktan çıkan tur taze zaman aşımı alır.
      this.#yeniTurBasladi();
      this.b.sureYenile();
    }
    return sonuc;
  }

  async yumusakKes(metin: string, s: ClaudeSorgu | undefined): Promise<boolean> {
    if (this.#rc && !this.#turSuruyor && !this.#kesme && !this.#yerelBekliyor) {
      // RC boşluğunda kesilecek tur yok: yönlendirme hemen yeni tur olur.
      if (this.g.ekle(metin) === 'kapali') return false;
      this.#yeniTurBasladi();
      this.b.sureYenile();
      return true;
    }
    if (this.#kesme || s?.interrupt === undefined || !this.g.beklet(metin)) return false;
    this.#kesme = true;
    this.e.kesmeBildirimi = true;
    const no = ++this.#kesmeNo;
    try {
      const istek = s.interrupt();
      this.b.onaylariKapat();
      await sinyalleBekle(Promise.resolve(istek), this.sinyal);
      return true;
    } catch {
      // Kesilen tur kapandıysa yönlendirme zaten iletildi.
      if (!this.#kesme || no !== this.#kesmeNo) return true;
      this.#kesmeBitir();
      this.g.bekletileniAt();
      return false;
    }
  }

  kapat(): void {
    this.#bostaDurdur();
    this.#uzakDurdur();
  }

  #uzakSonu(): boolean {
    const son = this.#ertelenen;
    const hata = this.#turHatasi ?? (son?.type === 'error' ? son : undefined);
    if (this.#yerelBekliyor || this.#kesme) {
      const mesaj = 'Claude akışı sonuç mesajı olmadan kapandı.';
      this.b.isle(hata === undefined ? { type: 'error', mesaj, kurtarilabilir: true } : { ...hata, mesaj: `${hata.mesaj}\n${mesaj}` });
      return true;
    }
    if (hata !== undefined) {
      this.b.isle(hata);
      return true;
    }
    if (!this.#uzakBitti && (!this.#araSonuc || this.#turSuruyor)) return false;
    if (son === undefined) {
      // Yerel rapor yoksa son uzak rapor verilir.
      if (this.#uzakRapor === undefined) return false;
      this.b.turSifirla();
      this.b.isle({ type: 'done', rapor: this.#uzakRapor });
      return true;
    }
    this.b.turSifirla();
    const rapor = son.type === 'done' && this.#uzakRapor !== undefined
      ? `${son.rapor}\n\n${UZAK_DEVAM}: ${this.#uzakRapor}` : undefined;
    this.b.isle(rapor === undefined || son.type !== 'done' ? son : { ...son, rapor });
    return true;
  }

  #komutIzle(uuid: string, durum: KomutDurumu): void {
    this.#uzakGoruldu = true;
    if (durum === 'queued' || durum === 'started') this.#bekleyenUzak.add(uuid);
    else this.#bekleyenUzak.delete(uuid);
    if (durum === 'started') {
      // Tur sürerken başlayan komut o tura katlanır; yalnız boştayken başlayan uzak tur açar.
      if (this.#turSuruyor) return;
      this.#turSuruyor = true;
      this.#uzakTur = uuid;
      this.b.sureYenile();
    } else if (durum !== 'queued' && uuid === this.#uzakTur) {
      // Turu açan komut result'sız bitti: tur kapanır, boşluk başlar.
      this.#turSuruyor = false;
      this.#uzakTur = undefined;
      this.b.turSifirla();
      if (this.#kesme) {
        // Yeni init'e dek gelebilecek result kapanan uzak tura aittir.
        this.#gecikenUzakSonuc = true;
        this.b.isle({ type: 'bilgi', tur: 'kesildi', metin: KESILDI_METNI });
        this.#kesmeBitir();
        this.#yonlendirmeyiBirak();
      }
    }
  }

  #yonlendirmeyiBirak(): void {
    this.b.sureYenile();
    if (this.g.birak() === 'iletildi') this.#yeniTurBasladi();
  }

  #yeniTurBasladi(): void {
    this.#turSuruyor = true;
    this.#uzakDurdur();
  }

  /** RC sayacı tur kapalı ve yerel kuyruk sonuçlanmışken kurulur. */
  #uzakGuncelle(yeniden = false): void {
    if (this.#turSuruyor || this.#kesme || this.#yerelBekliyor || !this.g.acik) {
      this.#uzakDurdur();
      return;
    }
    if (this.#uzakSayac === undefined || yeniden) this.#uzakKur();
  }

  #uzakKur(): void {
    this.#uzakDurdur();
    if (!this.g.acik) return;
    this.#uzakSayac = setTimeout(() => {
      this.#uzakSayac = undefined;
      this.#uzakBitti = true;
      this.b.bostaBekle(false);
      this.g.kapat();
      this.b.bostaBitir();
    }, this.uzakBostaMs ?? UZAK_BOSTA_MS);
    this.#uzakSayac.unref();
    this.b.bostaBekle(true);
  }

  #uzakDurdur(): void {
    if (this.#uzakSayac === undefined) return;
    clearTimeout(this.#uzakSayac);
    this.#uzakSayac = undefined;
    this.b.bostaBekle(false);
  }

  #ara(son: KosuOlayiGovdesi | undefined): void {
    this.#ertelenen = son;
    // Devam eki yalnız son yerel result'tan sonraki uzak result içindir.
    this.#uzakRapor = undefined;
    this.#araSonuc = true;
    this.#yeniTur = false;
    this.b.turSifirla();
  }

  #kesmeBitir(): void {
    this.#kesme = false;
    this.e.kesmeBildirimi = false;
  }

  #girdiyiKapat(): void {
    this.#bosta = undefined;
    // Kesilen tur result'ı gelmediyse yönlendirme yine verilir; kapanan girdi kuyruktakileri SDK'ya bırakır.
    if (this.#kesme) {
      this.#kesmeBitir();
      this.g.birak();
    }
    this.g.kapat();
  }

  #bostaKur(): void {
    if (this.#rc) {
      this.#uzakGuncelle(true);
      return;
    }
    if (!this.g.acik) return;
    this.#bosta = setTimeout(() => this.#girdiyiKapat(), this.beklemeMs);
    this.#bosta.unref();
  }

  #bostaDurdur(): void {
    clearTimeout(this.#bosta);
    this.#bosta = undefined;
  }
}
