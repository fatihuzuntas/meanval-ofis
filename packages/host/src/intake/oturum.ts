// İş Kabul sohbeti ve enjekte edilen oturum deposu.
import { createHash, randomUUID } from 'node:crypto';
import { IntakeAlanAdiSemasi, IntakeTaslagiSemasi, redact, type IntakeAlanAdi, type IntakeDurumu, type IntakeOnizleme, type IntakeSoru, type IntakeTaslagi } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { CikarimSonucu } from './cikarim.js';
import { dogrula, kabulTamamMi } from './dogrulama.js';
import { FINANS_ALANLARI, hizmetKimlikleriniCoz, hizmetTutarlariniGeriKoy, modelFinansSuz } from './finans.js';
import { formUygula, yamaUygula, type Reddedilen, type TarihCevirisi } from './kanit.js';
import { satirlariUret } from './onizleme.js';
import { SORU_METINLERI, bosTaslak, eksikAlanlar, eksikMi, formSorulari } from './taslak.js';
import { konusmaMaskele, type IntakeMesaji } from './talimat.js';

export interface IntakeOturumKaydi {
  id: string;
  /** Kayıt modu takma adı için sıra (Müşteri 1, Müşteri 2 …). */
  siraNo: number;
  olusturuldu: number;
  guncellendi: number;
  taslak: IntakeTaslagi;
  /** Redakte edilmiş konuşma. */
  mesajlar: IntakeMesaji[];
  mod: 'model' | 'form';
  modNedeni?: string;
  sorular: IntakeSoru[];
  ozet: string;
}

/** `intake_session` tablosunun soyutlaması. */
export interface IntakeOturumDeposu {
  al(id: string): IntakeOturumKaydi | undefined;
  yaz(kayit: IntakeOturumKaydi): void;
  duzenlenebilirMi?(id: string): boolean;
  sonSira?(): number;
}

export class BellekOturumDeposu implements IntakeOturumDeposu {
  readonly #kayitlar = new Map<string, IntakeOturumKaydi>();
  al(id: string): IntakeOturumKaydi | undefined {
    const k = this.#kayitlar.get(id);
    return k === undefined ? undefined : structuredClone(k);
  }
  yaz(kayit: IntakeOturumKaydi): void {
    this.#kayitlar.set(kayit.id, structuredClone(kayit));
  }
}

export class IntakeHatasi extends Error {
  constructor(readonly kod: 'oturum_yok' | 'm1de' | 'taslak_kilitli', mesaj: string) {
    super(mesaj);
    this.name = 'IntakeHatasi';
  }
}

export interface IntakeOturumlariBagimliliklari {
  depo?: IntakeOturumDeposu;
  cikarim: { cikar(g: { taslak: IntakeTaslagi; gecmis: readonly IntakeMesaji[]; sonMesaj: string }): Promise<CikarimSonucu> };
  simdi?: () => number;
  kimlikUret?: () => string;
}

export interface YanitGirdisi {
  oturumId: string;
  mesaj?: string | undefined;
  alanlar?: Readonly<Record<string, unknown>> | undefined;
  isaretler?: Readonly<Record<string, 'sonra' | 'uygulanmaz'>> | undefined;
}

/** Sorusu isteme sabit metinle giren alanlar: finans, hizmet kalemi (yerel etiket) ve fiyata dahil kararı. */
const SABIT_SORULU: ReadonlySet<IntakeAlanAdi> = new Set([...FINANS_ALANLARI, 'yenilenenHizmetler', 'hizmetFiyataDahil']);

/** Bu nedenlerle reddedilen eksik alan formda sorulur. */
const FORM_SORAN_RET: ReadonlySet<string> = new Set(['finans_formda', 'maskeli_deger', 'sema']);

/** Konuşmaya (dolayısıyla isteme) giren finans/hizmet sorusu sabit metindir: tutar, para birimi, etiket taşımaz. */
function istemSorusu(s: IntakeSoru): string {
  const ad = IntakeAlanAdiSemasi.safeParse(s.alan.replace(/\[\d+\]$/, ''));
  return ad.success && SABIT_SORULU.has(ad.data) ? SORU_METINLERI[ad.data] : s.soru;
}

export class IntakeOturumlari {
  readonly #depo: IntakeOturumDeposu;
  readonly #b: IntakeOturumlariBagimliliklari;
  readonly #kilitler = new Map<string, Promise<unknown>>();
  #sayac = 0;

  constructor(b: IntakeOturumlariBagimliliklari) {
    this.#b = b;
    this.#depo = b.depo ?? new BellekOturumDeposu();
    this.#sayac = this.#depo.sonSira?.() ?? 0;
  }

  get #simdi(): number {
    return (this.#b.simdi ?? Date.now)();
  }

  async baslat(mesaj?: string): Promise<IntakeDurumu> {
    const id = (this.#b.kimlikUret ?? randomUUID)();
    const taslak = bosTaslak();
    this.#depo.yaz({
      id, siraNo: ++this.#sayac, olusturuldu: this.#simdi, guncellendi: this.#simdi, taslak,
      mesajlar: [], mod: 'model', sorular: formSorulari(taslak), ozet: '',
    });
    return mesaj === undefined ? this.#durum(this.#al(id), [], []) : this.yanitla({ oturumId: id, mesaj });
  }

  /** Aynı oturumdaki yanıtlar sırayla işlenir (yarış yok). */
  yanitla(g: YanitGirdisi): Promise<IntakeDurumu> {
    return this.sirala(g.oturumId, () => this.#yanitla(g));
  }

  /** Sohbet ve kayıt aynı oturum kilidini kullanır. */
  sirala<T>(oturumId: string, calistir: () => T | Promise<T>): Promise<T> {
    const onceki = this.#kilitler.get(oturumId) ?? Promise.resolve();
    const is = onceki.then(calistir, calistir);
    const iz = is.catch(() => undefined);
    this.#kilitler.set(oturumId, iz);
    void iz.then(() => { if (this.#kilitler.get(oturumId) === iz) this.#kilitler.delete(oturumId); });
    return is;
  }

  /** Kayıt modu takma adı için oturum sırası. */
  siraNo(oturumId: string): number {
    return this.#al(oturumId).siraNo;
  }

  onizle(oturumId: string): IntakeOnizleme {
    const k = this.#al(oturumId);
    const sorunlar = dogrula(k.taslak, this.#simdi);
    return {
      oturumId, taslak: k.taslak, sorunlar, eksikler: eksikAlanlar(k.taslak),
      kabulTamam: kabulTamamMi(k.taslak, sorunlar),
      hash: createHash('sha256').update(JSON.stringify(k.taslak)).digest('hex'),
      satirlar: satirlariUret(k.taslak),
      // Yarım taslağa dönüşte sıradaki eksik sorular (son tur soruları; yoksa form soruları).
      sorular: k.sorular.length > 0 ? k.sorular : formSorulari(k.taslak),
    };
  }

  #al(id: string): IntakeOturumKaydi {
    const k = this.#depo.al(id);
    if (k === undefined) throw new IntakeHatasi('oturum_yok', 'İş kabul oturumu bulunamadı');
    return k;
  }

  async #yanitla(g: YanitGirdisi): Promise<IntakeDurumu> {
    const k = this.#al(g.oturumId);
    if (this.#depo.duzenlenebilirMi?.(g.oturumId) === false) {
      throw new IntakeHatasi('taslak_kilitli', 'Kayıt sonucu netleşene kadar taslak düzenlenemez');
    }
    let reddedilenler: Reddedilen[] = [];
    let cevirileri: TarihCevirisi[] = [];
    const topla = (r: { reddedilenler: Reddedilen[]; tarihCevirileri: TarihCevirisi[] }) => {
      reddedilenler = [...reddedilenler, ...r.reddedilenler];
      cevirileri = [...cevirileri, ...r.tarihCevirileri];
    };

    if (g.alanlar !== undefined || g.isaretler !== undefined) {
      const f = formUygula(k.taslak, g.alanlar ?? {}, g.isaretler ?? {}, this.#simdi);
      k.taslak = f.taslak;
      topla(f);
    }

    let modelSorulari: IntakeSoru[] | undefined;
    if (g.mesaj !== undefined) {
      const sonMesaj = redact(g.mesaj);
      const gecmis = [...k.mesajlar];
      k.mesajlar.push({ rol: 'kullanici', metin: sonMesaj });
      if (k.mod === 'form' && k.modNedeni === 'limit') {
        // Limit: başka hesaba geçilmez, model çağrılmaz; form 0 token ile sürer.
      } else {
        // Her kullanıcı mesajının gösterilen biçimi ilk gösterildiği turda sabitlenir (istem aynı maskeyi kurar).
        const istemMaskesi = konusmaMaskele(k.taslak, gecmis, sonMesaj);
        let sira = 0;
        for (const m of k.mesajlar) if (m.rol === 'kullanici') m.maskeli = istemMaskesi.kullanici[sira++] ?? m.metin;
        const c = await this.#b.cikarim.cikar({ taslak: k.taslak, gecmis, sonMesaj });
        if (c.tur === 'form') {
          k.mod = 'form';
          k.modNedeni = c.neden;
        } else {
          k.mod = 'model';
          delete k.modNedeni;
          const kullaniciMesajlari = k.mesajlar.filter((m) => m.rol === 'kullanici');
          const kullaniciMetni = kullaniciMesajlari.map((m) => m.metin).join('\n');
          // Kanıt mesaj mesaj, yalnız ham ve sağlayıcıya gösterilen biçimde aranır.
          const kanitMetinleri = kullaniciMesajlari.flatMap((m) => [m.metin, ...(m.maskeli === undefined ? [] : [m.maskeli])]);
          // Finans alanları ve fiyata dahil kararı yalnız formdan: modelin yazdığı atılır. Opak hizmet kimliği yerel anahtara döner.
          const f = modelFinansSuz(hizmetKimlikleriniCoz(k.taslak, c.guncellemeler));
          const h = hizmetTutarlariniGeriKoy(k.taslak, f.guncellemeler);
          topla({ reddedilenler: [...f.reddedilenler, ...h.reddedilenler], tarihCevirileri: [] });
          const y = yamaUygula(k.taslak, h.guncellemeler, {
            kullaniciMetni, kanitMetinleri, sonKanitMetinleri: [sonMesaj, istemMaskesi.son], sonMesaj, simdiMs: this.#simdi,
            formTutarlari: true,
          });
          k.taslak = y.taslak;
          topla(y);
          k.ozet = c.ozet;
          modelSorulari = c.sorular;
        }
      }
    }

    const sorunlar = dogrula(k.taslak, this.#simdi);
    // Model yolu kapanan bilinen eksik alan (finans, maskeli değer, şema hatası) sabit yerel form sorusuyla açılır.
    const kanitSorulari = reddedilenler.flatMap(r => {
      const alan = IntakeAlanAdiSemasi.safeParse(r.alan);
      return alan.success && (r.neden === 'para_birimi_kanitsiz'
        || (FORM_SORAN_RET.has(r.neden) && eksikMi(k.taslak, alan.data)
        && !(alan.data === 'odemePlani' && k.taslak.fiyat.durum !== 'dolu')))
        ? [{ alan: alan.data, soru: SORU_METINLERI[alan.data] }] : [];
    });
    // Satır sorunu (`yenilenenHizmetler[1]`) alan adıyla sorulur: tekilleşir ve formda giriş bulur.
    k.sorular = this.#sorular(k, [...sorunlar.flatMap((s) => (s.siddet === 'soru' || s.siddet === 'hata') && s.soru !== undefined
      ? [{ alan: s.alan.replace(/\[\d+\]$/, ''), soru: s.soru }] : []), ...kanitSorulari], modelSorulari);
    if (k.sorular.length > 0) k.mesajlar.push({ rol: 'calisan', metin: k.sorular.map(istemSorusu).join('\n'), guvenli: true });
    k.guncellendi = this.#simdi;
    this.#depo.yaz(k);
    return this.#durum(k, reddedilenler, cevirileri);
  }

  /** En çok üç soru: önce çelişki/hata soruları, sonra modelin hâlâ eksik alanlara dair soruları (form modunda form soruları). */
  #sorular(k: IntakeOturumKaydi, sorunSorulari: IntakeSoru[], modelSorulari: IntakeSoru[] | undefined): IntakeSoru[] {
    const sonuc: IntakeSoru[] = [];
    const ekle = (s: IntakeSoru) => {
      if (sonuc.length < 3 && !sonuc.some((x) => x.alan === s.alan)) sonuc.push(s);
    };
    sorunSorulari.forEach(ekle);
    const adaylar = modelSorulari === undefined || k.mod === 'form' ? formSorulari(k.taslak) : modelSorulari;
    for (const s of adaylar) {
      const ad = s.alan as keyof typeof SORU_METINLERI;
      if (!(ad in SORU_METINLERI) || !eksikMi(k.taslak, ad)) continue; // cevaplanmış ya da gereksiz alan sorulmaz
      if (ad === 'odemePlani' && k.taslak.fiyat.durum !== 'dolu') continue;
      ekle(s);
    }
    return sonuc;
  }

  #durum(k: IntakeOturumKaydi, reddedilenler: Reddedilen[], tarihCevirileri: TarihCevirisi[]): IntakeDurumu {
    return {
      oturumId: k.id, mod: k.mod, ...(k.modNedeni === undefined ? {} : { modNedeni: k.modNedeni }),
      taslak: k.taslak, ozet: k.ozet, sorular: k.sorular, sorunlar: dogrula(k.taslak, this.#simdi),
      reddedilenler, tarihCevirileri,
    };
  }
}

/** Taslak revizyonu ve eski kartın geçersizliği aynı transaction'da değişir. */
export class SqliteIntakeOturumDeposu implements IntakeOturumDeposu {
  constructor(private readonly db: Db) {}

  sonSira(): number {
    return this.db.get<{ sira: number }>(
      "SELECT COALESCE(MAX(json_extract(session_json, '$.siraNo')), 0) AS sira FROM intake_session",
    )?.sira ?? 0;
  }

  al(id: string): IntakeOturumKaydi | undefined {
    const s = this.db.get<{ draft_json: string; session_json: string }>(
      'SELECT draft_json, session_json FROM intake_session WHERE id = ?', id,
    );
    if (!s) return undefined;
    const meta = JSON.parse(s.session_json) as Omit<IntakeOturumKaydi, 'taslak'>;
    return { ...meta, taslak: IntakeTaslagiSemasi.parse(JSON.parse(s.draft_json)) };
  }

  tamamlananlariTemizle(simdi: number): number {
    const sinir = simdi - 30 * 86_400_000;
    return this.db.run(`
      UPDATE intake_session
      SET draft_json = ?, missing_json = '[]', preview_json = NULL,
        session_json = json_set(session_json, '$.mesajlar', json('[]'), '$.sorular', json('[]'), '$.ozet', '')
      WHERE status = 'kaydedildi' AND setup_status <> 'proje_kurulumu_bekliyor'
        AND updated_at <= ? AND preview_json IS NOT NULL
    `, JSON.stringify(bosTaslak()), sinir).changes;
  }

  duzenlenebilirMi(id: string): boolean {
    const s = this.db.get<{ status: string; pending_receipt: number }>(
      'SELECT status, pending_receipt FROM intake_session WHERE id = ?', id,
    );
    return !!s && s.pending_receipt === 0 && !['kaydediliyor', 'kaydedildi'].includes(s.status);
  }

  yaz(kayit: IntakeOturumKaydi): void {
    const { taslak, ...meta } = kayit;
    const taslakJson = JSON.stringify(taslak);
    const eksikler = JSON.stringify(eksikAlanlar(taslak));
    this.db.tx(() => {
      const s = this.db.get<{ draft_json: string; approval_id: string | null }>(
        'SELECT draft_json, approval_id FROM intake_session WHERE id = ?', kayit.id,
      );
      if (!s) {
        this.db.run(`
          INSERT INTO intake_session (id, status, draft_json, missing_json, created_at, updated_at, session_json)
          VALUES (?, 'taslak', ?, ?, ?, ?, ?)
        `, kayit.id, taslakJson, eksikler, kayit.olusturuldu, kayit.guncellendi, JSON.stringify(meta));
        return;
      }
      if (!this.duzenlenebilirMi(kayit.id)) {
        throw new IntakeHatasi('taslak_kilitli', 'Kayıt sonucu netleşene kadar taslak düzenlenemez');
      }
      if (s.draft_json !== taslakJson) {
        this.db.run(`
          UPDATE intake_session SET status = 'taslak', revision = revision + 1,
            mutation_key = NULL, approval_id = NULL, payload_hash = NULL, preview_json = NULL, error_json = NULL
          WHERE id = ?
        `, kayit.id);
        if (s.approval_id) this.db.run(
          "UPDATE approval SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'bekliyor'",
          kayit.guncellendi, s.approval_id,
        );
      }
      this.db.run(`
        UPDATE intake_session SET draft_json = ?, missing_json = ?, session_json = ?, updated_at = ? WHERE id = ?
      `, taslakJson, eksikler, JSON.stringify(meta), kayit.guncellendi, kayit.id);
    });
  }
}
