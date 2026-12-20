// Telefondan verilen işler (mobil-uygulama §5, §11): eşlenmiş cihazın imzalı `is.gonder`'i masaüstü "Genel müdür
// karar versin" yoluyla (GmPlanlaParamsSemasi → gm.planla) görev olur. PIN oturumu yoksa da kabul edilir ama plan
// yapılandırmadan bağımsız onay bekler (kartı onaylamak oturum ister); aşama değişimi `is.durum` (birleşmeli), canlı olaylar 300 ms öbeklenip `is.olay`,
// bitiş `is.sonuc` + nötr push. Köprü model çağırmaz: planlayan GM'dir.
import {
  GmPlanlaParamsSemasi, redact, type GmSonucu, type GorevYanitlaParams, type KayitliOlay, type KosuBaslatmaSonucu,
} from '@ofis/contracts';
import { IsSorusuSemasi, type IsSorusu, type MacYuk, type SonucKodu, type TelYuk } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import { raporAlintisi } from '../telegram/onayKartlari.js';
import { temizMetin } from '../telegram/yetkili.js';
import type { KimlikCevirici } from './anliklar.js';
import type { Zamanlayici } from './baglanti.js';
import type { MobilDepo } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import { isEkleriBirak, isEkleriCoz, isEkYaz, macEkKimligi, type IsEkDeposu } from './isEkleri.js';
import { isYaniti } from './isYaniti.js';
import { gorevCozucu, OlayObegi } from './olayObegi.js';
import { ozelGorevMu, ozelRaporAlintisi } from './ozelRapor.js';

export { OLAY_OBEK_MS } from './olayObegi.js';

type IsGonder = Extract<TelYuk, { tur: 'is.gonder' }>;
type IsIptal = Extract<TelYuk, { tur: 'is.iptal' }>;
type IsYanitla = Extract<TelYuk, { tur: 'is.yanitla' }>;
type IsEk = Extract<TelYuk, { tur: 'is.ek' }>;
type Asama = Extract<MacYuk, { tur: 'is.durum' }>['asama'];

export const BITTI = new Set<Asama>(['bitti', 'hata', 'iptal']);

/** Bitiş push'u yalnız durum taşır: prompt metni kilit ekranına gitmez (mobil-uygulama §147). */
export interface IsBitisi {
  gorevId: string;
  durum: 'bitti' | 'hata' | 'iptal';
  /** Görevin koşu sayısı: yanıtla yeniden açılan işin bitişi yeni push anahtarı alır (röle aynı anahtarı tekrarlamaz). */
  tur: number;
}

export interface IsKoprusuSecenekleri {
  db: Db;
  depo: MobilDepo;
  gm: () => Pick<GmRouter, 'planla'> | null;
  /** Bitmiş göreve yanıt (orkestra `gorev.yanitla`); yoksa telefondan yanıt desteklenmez. */
  yanitla: ((p: GorevYanitlaParams) => Promise<KosuBaslatmaSonucu>) | null;
  /** Telefon fotoğraflarının yazıldığı ek deposu (masaüstü `ek.yukle` ile aynı); yoksa ek desteklenmez. */
  ekler: IsEkDeposu | null;
  kayitModu: Pick<KayitModu, 'acik' | 'rev'>;
  kimlik: KimlikCevirici;
  /** Giden kutusu: kalıcı yazılan zarf kimliği ya da (cihaz/anahtar yok) null. */
  gonder: (yuk: MacYuk) => Promise<string | null>;
  bitisBildir: (b: IsBitisi) => Promise<void>;
  /** İşi gönderen cihazın açık PIN oturumu var mı. */
  yetkili: (b: IslemBaglami) => boolean;
  zamanlayici: Zamanlayici;
  saat: () => number;
  log: (satir: string) => void;
}

/** Görevin telefondaki aşaması (DB'den; olay sırasından bağımsız). */
export function asamaHesapla(db: Db, gorevId: string): Asama | null {
  const g = db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId);
  if (g === undefined) return null;
  switch (g.status) {
    case 'planlaniyor': return 'alindi';
    case 'plan_bekliyor': return 'plan_bekliyor';
    case 'bitti': case 'hata': case 'iptal': return g.status;
    default: break;
  }
  const onay = db.get(`SELECT 1 AS v FROM approval WHERE task_id = ? AND status = 'bekliyor'`, gorevId);
  if (onay !== undefined) return 'onay_bekliyor';
  const calisan = db.get(`SELECT 1 AS v FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?
    AND r.status IN ('basliyor', 'calisiyor', 'onay_bekliyor', 'limit_bekliyor')`, gorevId);
  return calisan === undefined ? 'planlandi' : 'calisiyor';
}

/**
 * `is.sonuc.soru` gönderilsin mi: eski Cep'in katı şeması alanı tanımaz ve zarfı reddeder (kuyruk tıkanır).
 * Cep bu sürümle yayınlanıp telefonda yenilenince true yapılmalı (VADE_SAATLI_GONDER ile aynı yöntem).
 */
export const IS_SORUSU_GONDER = { acik: true };

/**
 * Görevin en son koşusunun (yanıtın gideceği koşu) son `done` olayındaki seçenekli soru. O koşunun done'u yoksa
 * (hata/iptal) ya da hassas görevde (gövde boş yazılır) soru yok.
 */
export function sonSoru(db: Db, gorevId: string): IsSorusu | undefined {
  const r = db.get<{ payload: string }>(`SELECT e.payload FROM event e WHERE e.type = 'done' AND e.run_id = (
    SELECT r.id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ? ORDER BY r.rowid DESC LIMIT 1)
    ORDER BY e.id DESC LIMIT 1`, gorevId);
  if (r === undefined) return undefined;
  try {
    const s = IsSorusuSemasi.safeParse((JSON.parse(r.payload) as { soru?: unknown }).soru);
    return s.success ? s.data : undefined;
  } catch {
    return undefined;
  }
}

function gmKodu(s: Exclude<GmSonucu, { tur: 'gorev' }>): SonucKodu {
  if (s.tur === 'gm_kapali') return 'gm_kapali';
  if (s.tur === 'desteklenmiyor') return 'desteklenmiyor';
  return 'plan_olusturulamadi';
}

/** Görev başlığı: prompt'un ilk dolu satırı (en çok 120). */
export function gorevBasligi(prompt: string): string | null {
  const ilk = prompt.split('\n').find((s) => s.trim() !== '')?.trim() ?? '';
  return ilk === '' ? null : temizMetin(ilk, 120);
}

/** Telefona giden adım satırları (çalışan kimliği ofis biçiminde olanlar, en çok 20). */
export function adimlarOku(db: Db, kimlik: KimlikCevirici, gorevId: string): { calisanId: string; durum: string }[] {
  const adimlar = db.all<{ employee_id: string; status: string }>(
    'SELECT employee_id, status FROM step WHERE task_id = ? ORDER BY idx LIMIT 20', gorevId);
  return adimlar.flatMap((a) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(a.employee_id)
    ? [{ calisanId: kimlik.sun('calisan', a.employee_id), durum: a.status.slice(0, 40) }] : []);
}

export class IsKoprusu {
  readonly #s: IsKoprusuSecenekleri;
  readonly #bitiriliyor = new Set<string>();
  readonly #obek: OlayObegi;
  readonly #gorevi: (o: KayitliOlay) => string | undefined;

  constructor(s: IsKoprusuSecenekleri) {
    this.#s = s;
    this.#gorevi = gorevCozucu(s.db);
    this.#obek = new OlayObegi({ kayitModu: s.kayitModu, zamanlayici: s.zamanlayici, gonder: s.gonder, log: s.log, bosalt: (id) => this.#bosalt(id) });
  }

  /** Fotoğraf parçası: ek deposuna yazılır; iş/yanıt son parçadan sonra gelir (telefonda önkoşul). */
  ek(yuk: IsEk): Promise<IslemSonucu> {
    return isEkYaz(this.#s.ekler, yuk);
  }

  /** İş ya da yanıt kesin olarak bağlanmadıysa telefonun bağsız fotoğrafları Mac'te bırakılmaz. */
  async gonder(yuk: IsGonder, b: IslemBaglami): Promise<IslemSonucu> {
    const s = await this.#gonder(yuk, b);
    if (s.durum !== 'tamam') isEkleriBirak(this.#s.ekler, yuk.ekler);
    return s;
  }

  async yanitla(yuk: IsYanitla, b: IslemBaglami): Promise<IslemSonucu> {
    const s = await this.#yanitla(yuk, b);
    if (s.durum !== 'tamam') isEkleriBirak(this.#s.ekler, yuk.ekler);
    return s;
  }

  async #gonder(yuk: IsGonder, b: IslemBaglami): Promise<IslemSonucu> {
    // Yarım kalmış işlem: kalıcı bağlı görev yeniden planlanmaz; bağsız aday varsa hiçbiri sahiplenilmez.
    if (b.kurtarma !== undefined) {
      const var_ = this.#oncekiGorev(yuk, b.kurtarma.alindi);
      if (var_ === 'belirsiz') return { durum: 'belirsiz', kod: 'belirsiz' };
      if (var_ !== null) return { durum: 'tamam', gorevId: var_ };
    }
    const ekler = yuk.ekler === undefined ? null : isEkleriCoz(this.#s.ekler, yuk.ekler);
    if (ekler !== null && 'ret' in ekler) return ekler.ret;
    // Oturumsuz imzalı iş kabul edilir; plan onayı zorunlu olur (lead kararı, mobil-uygulama §135).
    const oturumlu = b.kurtarma?.yetkili === true || this.#s.yetkili(b);
    if (oturumlu && b.kurtarma?.yetkili !== true) this.#s.depo.gelenYetkili(yuk.islemId);
    const gm = this.#s.gm();
    if (gm === null) return { durum: 'ret', kod: 'gm_kapali' };
    const projeId = yuk.projeId === undefined ? undefined : this.#s.kimlik.coz('proje', yuk.projeId);
    const calisanId = yuk.calisanId === undefined ? undefined : this.#s.kimlik.coz('calisan', yuk.calisanId);
    const p = GmPlanlaParamsSemasi.safeParse({
      prompt: yuk.metin, ...(projeId === undefined ? {} : { projeId }), ...(calisanId === undefined ? {} : { calisanId }),
      ...(ekler === null ? {} : { ekler: ekler.ids }),
    });
    if (!p.success) return { durum: 'ret', kod: 'gecersiz_yuk' };
    let s: GmSonucu;
    try {
      s = oturumlu ? await gm.planla(p.data) : await gm.planla(p.data, { planOnayiZorla: true });
    } catch (hata) {
      const kod = (hata as { kod?: unknown }).kod;
      this.#s.log(`mobil köprü: görev oluşturulamadı${typeof kod === 'string' ? ` (${kod})` : ''}`);
      if (kod === 'proje_yok' || kod === 'bulunamadi') return { durum: 'ret', kod: 'proje_yok' };
      if (kod === 'kayit_modu') return { durum: 'ret', kod: 'kayit_modu' };
      if (typeof kod === 'string' && kod.startsWith('ek_')) return { durum: 'ret', kod: 'gecersiz_yuk', mesaj: 'Fotoğraflar işe eklenemedi; yeniden gönder.' };
      return { durum: 'belirsiz', kod: 'belirsiz' };
    }
    if (s.tur !== 'gorev') return { durum: 'ret', kod: gmKodu(s) };
    const asama = asamaHesapla(this.#s.db, s.gorevId) ?? 'alindi';
    this.#s.depo.isEkle(s.gorevId, yuk.islemId, asama);
    await this.#durumGonder(s.gorevId, yuk.islemId, asama);
    return { durum: 'tamam', gorevId: s.gorevId };
  }

  /**
   * Önceki örnekte bu işlem için oluşmuş görev: yalnız mobil_is bağı kesindir. Bağ yoksa alındıktan sonra aynı
   * (redakte) metinle açılmış bağsız görev, tek de olsa çok da olsa, başka işlemin olabilir: `belirsiz`
   * (görev sahiplenilmez, yeniden de planlanmaz). Aday yoksa `null`: iş normal yoldan planlanır.
   */
  #oncekiGorev(yuk: IsGonder, alindi: number): string | 'belirsiz' | null {
    const bagli = this.#s.db.get<{ gorev_id: string }>('SELECT gorev_id FROM mobil_is WHERE islem_id = ?', yuk.islemId);
    if (bagli !== undefined) return bagli.gorev_id;
    // Ekli işte görev ekin bağıyla kesin bilinir (görev ve bağ tek işlemde yazılır): mobil_is bağı tamamlanır.
    const ilkEk = yuk.ekler?.[0];
    const ekli = ilkEk === undefined ? undefined : this.#s.db.get<{ task_id: string }>(
      'SELECT task_id FROM task_attachment WHERE id = ? AND task_id IS NOT NULL', macEkKimligi(ilkEk));
    if (ekli !== undefined) {
      this.#s.depo.isEkle(ekli.task_id, yuk.islemId, asamaHesapla(this.#s.db, ekli.task_id) ?? 'alindi');
      return ekli.task_id;
    }
    // Orkestrasyon prompt'u redakte saklar (servis/zincir `redact`); karşılaştırma aynı biçimle.
    const aday = this.#s.db.get<{ id: string }>(`SELECT id FROM task WHERE prompt = ? AND created_at >= ?
      AND id NOT IN (SELECT gorev_id FROM mobil_is) LIMIT 1`, redact(yuk.metin.trim()), alindi);
    return aday === undefined ? null : 'belirsiz';
  }

  /**
   * Yalnız henüz başlamamış (GM'e verilmemiş) iş iptal edilir. Boşaltma partisinde iptal hedef işten önce
   * işlenir (gelen.ts önceliği); hedefin sonucu hemen `ret` bildirilir, sonra gelen hedef zarfı `zaten` olur.
   */
  async iptal(yuk: IsIptal, b: IslemBaglami): Promise<IslemSonucu> {
    const hedef = this.#s.depo.gelen(yuk.hedefIslemId);
    if (hedef === null) {
      const mesaj = 'İptal edildi';
      const kayit = JSON.stringify({ durum: 'ret', mesaj });
      this.#s.depo.gelenSonucla({ islemId: yuk.hedefIslemId, cihazId: b.cihazId, tur: 'is.gonder' }, 'ret', kayit, this.#s.saat());
      await this.#s.gonder({ tur: 'islem.sonuc', modRev: this.#s.kayitModu.rev, islemId: yuk.hedefIslemId, durum: 'ret', mesaj });
      return { durum: 'tamam' };
    }
    if (hedef.durum === 'ret' && hedef.gorevId === null) return { durum: 'tamam' };
    return { durum: 'ret', kod: 'baslamis' };
  }

  /**
   * Bitmiş telefon işine yanıt: yalnız telefondan verilmiş (mobil_is bağlı) görev. Aynı oturum kullanıcının metniyle
   * sürer; iş yeniden açılır (bitişi yeniden bildirilir). Kurtarılmaz: yarım kalırsa `belirsiz` (çift koşu olmasın).
   */
  async #yanitla(yuk: IsYanitla, b: IslemBaglami): Promise<IslemSonucu> {
    const is = this.#s.depo.is(yuk.gorevId);
    if (is === null) return { durum: 'ret', kod: 'gorev_yok' };
    const s = await isYaniti(this.#s, yuk, b);
    if (s.durum !== 'tamam') return s;
    const asama = asamaHesapla(this.#s.db, yuk.gorevId) ?? 'planlandi';
    this.#s.depo.isYenidenAc(yuk.gorevId, asama);
    await this.#durumGonder(yuk.gorevId, is.islemId, asama);
    return { durum: 'tamam', gorevId: yuk.gorevId };
  }

  /** Olay akışı: izlenen görevin olayları öbeklenir, aşama değişince durum gönderilir. */
  olay(o: KayitliOlay): void {
    const gorevId = this.#gorevi(o);
    if (gorevId === undefined || this.#s.depo.is(gorevId) === null) return;
    this.#obek.ekle(gorevId, o);
  }

  /** Bağlanınca/eşitlemede: açık işlerin aşamasını yeniden gönderir, kaçmış bitişleri bildirir. */
  async esitle(): Promise<void> {
    for (const is of this.#s.depo.acikIsler()) {
      const asama = asamaHesapla(this.#s.db, is.gorevId);
      if (asama === null) continue;
      if (asama !== is.sonAsama) this.#s.depo.isAsamaYaz(is.gorevId, asama);
      await this.#durumGonder(is.gorevId, is.islemId, asama);
      if (BITTI.has(asama)) await this.#bitir(is.gorevId, is.islemId, asama);
    }
  }

  kapat(): void {
    this.#obek.kapat();
  }

  async #bosalt(gorevId: string): Promise<void> {
    const is = this.#s.depo.is(gorevId);
    if (is === null) return;
    await this.#obek.gonder(gorevId);
    const asama = asamaHesapla(this.#s.db, gorevId);
    if (asama === null || asama === is.sonAsama) return;
    // Bitmiş iş yeniden açıldı (yanıt, kaldığı yerden; telefondan ya da masaüstünden): bitişi yeniden bildirilir.
    if (BITTI.has(is.sonAsama as Asama) && !BITTI.has(asama)) this.#s.depo.isYenidenAc(gorevId, asama);
    else this.#s.depo.isAsamaYaz(gorevId, asama);
    await this.#durumGonder(gorevId, is.islemId, asama);
    if (BITTI.has(asama)) await this.#bitir(gorevId, is.islemId, asama);
  }

  #gorevBilgisi(gorevId: string): { baslik: string | null; hassas: boolean } {
    const t = this.#s.db.get<{ prompt: string; sensitivity: string }>('SELECT prompt, sensitivity FROM task WHERE id = ?', gorevId);
    if (t === undefined || this.#s.kayitModu.acik) return { baslik: null, hassas: t?.sensitivity !== 'is' };
    return { baslik: gorevBasligi(t.prompt), hassas: t.sensitivity !== 'is' };
  }

  async #durumGonder(gorevId: string, islemId: string, asama: Asama): Promise<void> {
    const { baslik } = this.#gorevBilgisi(gorevId);
    await this.#s.gonder({
      tur: 'is.durum', modRev: this.#s.kayitModu.rev, islemId, gorevId, asama,
      ...(baslik === null ? {} : { baslik: baslik.slice(0, 200) }),
      adimlar: adimlarOku(this.#s.db, this.#s.kimlik, gorevId),
      guncellendi: this.#s.saat(),
    });
  }

  /** Bitiş: `is.sonuc` kalıcı giden kutusuna yazıldıktan SONRA bildirildi işaretlenir (kapanışta kaybolmaz). */
  async #bitir(gorevId: string, islemId: string, durum: Asama): Promise<void> {
    if (durum !== 'bitti' && durum !== 'hata' && durum !== 'iptal') return;
    if (this.#bitiriliyor.has(gorevId) || this.#s.depo.is(gorevId)?.bittiBildirildi !== false) return;
    this.#bitiriliyor.add(gorevId);
    try {
      // Özel (ekli) görevde done.rapor DB'de boştur: özet son koşunun rapor.md bölümünden (eski `is` koşusundan değil).
      const ozet = this.#s.kayitModu.acik ? '' : ozelGorevMu(this.#s.db, gorevId)
        ? (await ozelRaporAlintisi(this.#s.db, gorevId)) ?? '' : raporAlintisi(this.#s.db, gorevId) ?? '';
      const soru = this.#s.kayitModu.acik || !IS_SORUSU_GONDER.acik ? undefined : sonSoru(this.#s.db, gorevId);
      const zarf = await this.#s.gonder({
        tur: 'is.sonuc', modRev: this.#s.kayitModu.rev, islemId, gorevId, durum, ozet: ozet.slice(0, 2000), bitti: this.#s.saat(),
        ...(soru === undefined ? {} : { soru }),
      });
      // Cihaz varken zarf yazılamadıysa (anahtar yok) sonraki eşitleme yeniden dener.
      if (zarf === null && this.#s.depo.etkinCihaz() !== null) return;
      if (!this.#s.depo.isBittiIsaretle(gorevId)) return;
      const tur = this.#s.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?', gorevId)?.n ?? 0;
      await this.#s.bitisBildir({ gorevId, durum, tur });
    } finally {
      this.#bitiriliyor.delete(gorevId);
    }
  }
}
