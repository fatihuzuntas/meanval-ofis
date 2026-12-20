// Terminal geçmişi (plan 7, S16 §6): ofis kayıtları (DB, içeriksiz) ve hesabın dış Claude oturumları
// (çocuk süreç, yalnız bellek) ayrı sunulur. Dış liste önbelleklenmez; kayıt modunda sorgu başlamaz,
// uçuşta mod revizyonu değişirse sonuç atılır. Sürdürme öncesi hesap ve klasör üyeliği doğrulanır.
import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  TERMINAL_HATA_KODLARI, TerminalDisOturumuSemasi, TerminalOturumuSemasi,
  type TerminalDisOturumu, type TerminalHedef, type TerminalOturumu,
} from '@ofis/contracts';
import type { KayitModu } from '../cikis/kayitModu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { kisiselHedefId } from './calismaAlani.js';
import type { TerminalDepo, TerminalHedefTuru, TerminalOturumu as DepoOturumu } from './depo.js';
import { cocukKaynagi, type DisOturumKaydi, type GecmisKaynagi } from './listeCocugu.js';

export const DIS_GECMIS_VARSAYILAN = 30;
const SDK_AZAMI = 500;

/** Hedefin DB'deki karşılığı: proje kimliği ya da kişisel konunun opak özeti (konu adı ofis.db'ye yazılmaz). */
export function hedefKimligi(hedef: TerminalHedef): { hedefTur: TerminalHedefTuru; hedefId: string } {
  return hedef.tur === 'proje'
    ? { hedefTur: 'proje', hedefId: hedef.projeId }
    : { hedefTur: 'kisisel', hedefId: kisiselHedefId(hedef.konu) };
}

type AdCozucu = (id: string) => string | undefined;

export interface OfisOturumFiltresi {
  hedef?: TerminalHedef;
  hesapId?: string;
  sinir?: number;
}

/** Kişisel satırın konusu diskteki klasörden çözülür; klasör yoksa satır gösterilmez. */
function sunumaCevir(k: DepoOturumu, projeAdi: AdCozucu, konuAdi: AdCozucu): TerminalOturumu | null {
  const konu = k.hedefTur === 'kisisel' ? konuAdi(k.hedefId) : undefined;
  if (k.hedefTur === 'kisisel' && konu === undefined) return null;
  const hedef: TerminalHedef = konu === undefined
    ? { tur: 'proje', projeId: k.hedefId, ad: projeAdi(k.hedefId) ?? k.hedefId }
    : { tur: 'kisisel', konu };
  const aday = TerminalOturumuSemasi.safeParse({
    termId: k.termId, sessionId: k.sessionId, hedef, hesapId: k.hesapId,
    durum: k.durum, baslangic: k.baslangic, sonEtkinlik: k.sonEtkinlik,
  });
  return aday.success ? aday.data : null;
}

/** Ofisin kendi terminal oturumları; yalnız kimlik, hedef, hesap ve zaman (içerik yok). */
export function ofisOturumlari(
  depo: Pick<TerminalDepo, 'liste'>,
  filtre: OfisOturumFiltresi = {},
  projeAdi: AdCozucu = () => undefined,
  /** Opak kişisel kimlik → konu adı (kisiselKonuEslemesi). */
  konuAdi: AdCozucu = () => undefined,
): TerminalOturumu[] {
  const hedef = filtre.hedef === undefined ? {} : hedefKimligi(filtre.hedef);
  return depo.liste({ ...hedef, hesapId: filtre.hesapId, sinir: filtre.sinir })
    .map((k) => sunumaCevir(k, projeAdi, konuAdi))
    .filter((k): k is TerminalOturumu => k !== null);
}

export interface TerminalGecmisiSecenekleri {
  depo: Pick<TerminalDepo, 'liste' | 'sessiondanGetir'>;
  kayitModu: Pick<KayitModu, 'acik' | 'rev'>;
  /** Hedefin çalışma kökü (host çözer); geçersiz hedefte fırlatır. */
  kokCoz: (hedef: TerminalHedef) => string | Promise<string>;
  /** Hesabın CLAUDE_CONFIG_DIR'i; varsayılan hesapta undefined, bilinmeyen hesapta fırlatır. */
  hesapDizini: (hesapId: string) => string | undefined;
  /** Bellekte bu oturum için canlı terminal var mı. */
  canliMi?: (sessionId: string) => boolean;
  kaynak?: GecmisKaynagi;
}

/** Sürdürmeye hazır, doğrulanmış oturum. */
export interface SurdurOnayi {
  sessionId: string;
  kok: string;
  hesapDizini: string | undefined;
}

const hata = (kod: string, mesaj: string): IpcHatasi => new IpcHatasi(kod, mesaj);

async function gercekYol(yol: string): Promise<string> {
  try {
    return await realpath(yol);
  } catch {
    return resolve(yol);
  }
}

export class TerminalGecmisi {
  readonly #s: TerminalGecmisiSecenekleri;
  readonly #kaynak: GecmisKaynagi;

  constructor(sec: TerminalGecmisiSecenekleri) {
    this.#s = sec;
    this.#kaynak = sec.kaynak ?? cocukKaynagi();
  }

  #kayitModuDenetle(rev?: number): void {
    const { kayitModu } = this.#s;
    if (kayitModu.acik || (rev !== undefined && kayitModu.rev !== rev)) {
      throw hata(TERMINAL_HATA_KODLARI.kayitModu, 'Kayıt modunda geçmiş sorgulanamaz');
    }
  }

  #hesapDizini(hesapId: string): string | undefined {
    try {
      return this.#s.hesapDizini(hesapId);
    } catch {
      throw hata(TERMINAL_HATA_KODLARI.hesapGecersiz, 'Hesap kullanılamıyor');
    }
  }

  async #kok(hedef: TerminalHedef): Promise<{ kok: string; gercek: string }> {
    let kok: string;
    try {
      kok = await this.#s.kokCoz(hedef);
    } catch (e) {
      if (e instanceof IpcHatasi) throw e;
      throw hata(TERMINAL_HATA_KODLARI.hedefGecersiz, 'Hedef klasörü çözülemedi');
    }
    return { kok, gercek: await gercekYol(kok) };
  }

  /** Klasör üyeliği: SDK'nın bildirdiği cwd, hedef kökün kendisi olmalı. */
  #ayniKlasor(cwd: string | undefined, kok: { kok: string; gercek: string }): boolean {
    if (cwd === undefined || cwd.length === 0) return false;
    const c = resolve(cwd);
    return c === kok.gercek || c === resolve(kok.kok);
  }

  #canli(sessionId: string): boolean {
    return this.#s.canliMi?.(sessionId) === true || this.#s.depo.sessiondanGetir(sessionId)?.durum === 'canli';
  }

  /** Hesabın bu klasördeki dış oturumları; ofisin kendi oturumları çıkarılır. Önbellek yok. */
  async disGecmis(hedef: TerminalHedef, hesapId: string, sinir = DIS_GECMIS_VARSAYILAN): Promise<TerminalDisOturumu[]> {
    this.#kayitModuDenetle();
    const rev = this.#s.kayitModu.rev;
    const hesapDizini = this.#hesapDizini(hesapId);
    const kok = await this.#kok(hedef);
    this.#kayitModuDenetle(rev);
    const istenen = Number.isFinite(sinir) ? Math.min(100, Math.max(1, Math.trunc(sinir))) : DIS_GECMIS_VARSAYILAN;
    const ofisSayisi = this.#s.depo.liste({ ...hedefKimligi(hedef), hesapId }).length;
    const ham = await this.#kaynak.listele(kok.kok, Math.min(SDK_AZAMI, istenen + ofisSayisi), hesapDizini);
    // Uçuşta kayıt modu açıldıysa ya da mod değiştiyse sonuç atılır.
    this.#kayitModuDenetle(rev);
    const gorulen = new Set<string>();
    const sonuc: TerminalDisOturumu[] = [];
    for (const k of ham) {
      if (sonuc.length >= istenen) break;
      if (gorulen.has(k.sessionId)) continue;
      gorulen.add(k.sessionId);
      // Yalnız aynı hesabın ofis satırı çıkarılır: başka hesabın satırı bu hesabın dış oturumunu gizlemez.
      const ofis = this.#s.depo.sessiondanGetir(k.sessionId);
      if (ofis !== undefined && ofis.hesapId === hesapId) continue;
      if (!this.#ayniKlasor(k.cwd, kok)) continue;
      const aday = TerminalDisOturumuSemasi.safeParse(disSunum(k));
      if (aday.success) sonuc.push(aday.data);
    }
    return sonuc;
  }

  /**
   * Oturum içi yeni kimliğin (/clear, /resume) DB'ye yazılmadan önceki doğrulaması: kimlik seçilen hesabın
   * dizininde bulunmalı ve cwd'si hedef kökle eşleşmeli. Kayıt modu ve canlılık sorulmaz; her hata false.
   */
  async oturumDogrula(sessionId: string, hedef: TerminalHedef, hesapId: string): Promise<boolean> {
    if (!TerminalDisOturumuSemasi.shape.sessionId.safeParse(sessionId).success) return false;
    try {
      const hesapDizini = this.#hesapDizini(hesapId);
      const kok = await this.#kok(hedef);
      const bilgi = await this.#kaynak.bilgi(kok.kok, sessionId, hesapDizini);
      return bilgi?.sessionId === sessionId && this.#ayniKlasor(bilgi.cwd, kok);
    } catch {
      return false;
    }
  }

  /**
   * Sürdürme öncesi doğrulama: oturum seçilen hesabın dizininde bulunmalı, cwd'si hedef kökle eşleşmeli ve
   * aynı oturum için canlı terminal olmamalı. Kesin kilit PTY başlatılırken ayrıca alınır.
   */
  async surdurDogrula(sessionId: string, hedef: TerminalHedef, hesapId: string): Promise<SurdurOnayi> {
    // Kimlik çocuğa ve SDK'nın dosya yoluna gider; UUID dışı değer hiç sorulmaz.
    if (!TerminalDisOturumuSemasi.shape.sessionId.safeParse(sessionId).success) {
      throw hata(TERMINAL_HATA_KODLARI.hesapGecersiz, 'Oturum bulunamadı');
    }
    if (this.#canli(sessionId)) throw hata(TERMINAL_HATA_KODLARI.oturumMesgul, 'Bu oturum zaten açık');
    const ofis = this.#s.depo.sessiondanGetir(sessionId);
    if (ofis !== undefined) {
      if (ofis.hesapId !== hesapId) throw hata(TERMINAL_HATA_KODLARI.hesapGecersiz, 'Oturum başka bir hesaba ait');
      const h = hedefKimligi(hedef);
      if (ofis.hedefTur !== h.hedefTur || ofis.hedefId !== h.hedefId) {
        throw hata(TERMINAL_HATA_KODLARI.hedefGecersiz, 'Oturum başka bir klasöre ait');
      }
    }
    const hesapDizini = this.#hesapDizini(hesapId);
    const kok = await this.#kok(hedef);
    const bilgi = await this.#kaynak.bilgi(kok.kok, sessionId, hesapDizini);
    if (bilgi?.sessionId !== sessionId) {
      throw hata(TERMINAL_HATA_KODLARI.hesapGecersiz, 'Oturum bu hesapta bulunamadı');
    }
    if (!this.#ayniKlasor(bilgi.cwd, kok)) throw hata(TERMINAL_HATA_KODLARI.hedefGecersiz, 'Oturum bu klasöre ait değil');
    if (this.#canli(sessionId)) throw hata(TERMINAL_HATA_KODLARI.oturumMesgul, 'Bu oturum zaten açık');
    return { sessionId, kok: kok.kok, hesapDizini };
  }
}

function disSunum(k: DisOturumKaydi): TerminalDisOturumu {
  return {
    sessionId: k.sessionId,
    baslik: k.baslik,
    sonDegisim: k.lastModified,
    ...(k.gitBranch === undefined || k.gitBranch.length === 0 ? {} : { gitDali: k.gitBranch }),
  };
}
