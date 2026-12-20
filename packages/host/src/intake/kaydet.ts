import { createHash, randomUUID } from 'node:crypto';
import {
  OfisYamlSemasi, type IntakeBekleyenOturum, type IntakeIkinciIsParams, type IntakeKayitAsamasi, type IntakeKayitDurumu,
  type IntakeM1aKaydetParams, type IntakeOnayHazirlaParams, type IntakeTaslagi, type IntakeYarimTaslak,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { intakeProjesiniHazirla, intakeProjesiniYaz, type IntakeProjesi } from '../kurum/intakeProjesi.js';
import { MEANVAL, showcaseBagiAl, type OfisYamlBagi } from '../showcase/bag.js';
import { projeKokuDizini } from '../yasam/yol.js';
import type { ShowcaseIstemcisi, ShowcaseMakbuz, ShowcaseSonuc } from '../showcase/istemci.js';
import type { ShowcaseIntake } from '../showcase/intakeSemasi.js';
import type { IntakeCiktilari } from '../showcase/kayitCiktilari.js';
import { ikinciIsKarari } from './ikinciIs.js';
import { IntakeOnizlemeHatasi, kayitOnizle } from './onizleme.js';
import { IntakeOturumlari, SqliteIntakeOturumDeposu, type IntakeOturumlariBagimliliklari } from './oturum.js';
import { yarimTaslaklar } from './taslaklar.js';

type Hata = NonNullable<IntakeKayitDurumu['hata']>;
type Kurulum = IntakeKayitDurumu['kurulum'];
interface Onizleme {
  secim: IntakeOnayHazirlaParams;
  teklif: ShowcaseIntake;
  proje: IntakeProjesi | null;
  configOzeti: string;
  crmHedefi?: string;
}

interface Satir {
  status: IntakeKayitAsamasi;
  revision: number;
  approval_id: string | null;
  payload_hash: string | null;
  pending_receipt: number;
  setup_status: Kurulum;
  local_project_id: string | null;
  preview_json: string | null;
  crm_ids_json: string | null;
  error_json: string | null;
}

/** Yarım kalanlar listesinde onay kartı ömrü ve liste sınırı (F3). */
const ONAY_KARTI_OMRU_MS = 7 * 86_400_000;
const BEKLEYEN_SINIRI = 20;

export interface IntakeKayitBagimliliklari {
  db: Db;
  crm: ShowcaseIstemcisi;
  config: OfisYamlBagi;
  ciktilar: IntakeCiktilari;
  cikarim: IntakeOturumlariBagimliliklari['cikarim'];
  simdi?: () => number;
  /** M7: proje kurulumu bitince İş Kabul → proje sorumlusu teslim olayı (hatası kaydı bozmaz). */
  teslim?: (projeId: string) => void;
  /** Claude taşıyıcısı ve İş Kabul çalışanı hazır mı (yoksa yalnız form yolu); verilmezse hazır sayılır. */
  saglayiciHazir?: () => boolean;
}

export class IntakeKayit {
  readonly oturumlar: IntakeOturumlari;
  readonly #depo: SqliteIntakeOturumDeposu;

  constructor(private readonly b: IntakeKayitBagimliliklari) {
    this.#depo = new SqliteIntakeOturumDeposu(b.db);
    this.tamamlananlariTemizle();
    this.oturumlar = new IntakeOturumlari({
      depo: this.#depo, cikarim: b.cikarim, ...(b.simdi ? { simdi: b.simdi } : {}),
    });
  }

  get #simdi() { return (this.b.simdi ?? Date.now)(); }

  saglayiciHazir(): boolean {
    return this.b.saglayiciHazir?.() ?? true;
  }

  tamamlananlariTemizle(): number {
    return this.#depo.tamamlananlariTemizle(this.#simdi);
  }

  /**
   * Yarım kalanlar: onay bekleyen kart (son 7 gün), makbuz bekleyen yazım ya da bekleyen proje kurulumu (yalnız
   * kimlik, en çok 20). Sonucu belirsiz yazım ve kurulum yaştan bağımsız ve önce listelenir; terk edilmiş eski
   * "Kayda hazırla" kartları listeyi doldurmaz.
   */
  bekleyenler(): IntakeBekleyenOturum[] {
    return this.b.db.all<{ id: string; pending_receipt: number; setup_status: Kurulum }>(`
      SELECT id, pending_receipt, setup_status FROM intake_session
      WHERE pending_receipt = 1 OR setup_status = 'proje_kurulumu_bekliyor' OR (status = 'onay_bekliyor' AND updated_at > ?)
      ORDER BY (pending_receipt = 1 OR setup_status = 'proje_kurulumu_bekliyor') DESC, updated_at DESC, id
      LIMIT ${BEKLEYEN_SINIRI}
    `, this.#simdi - ONAY_KARTI_OMRU_MS).map(s => ({ oturumId: s.id, tekrar: s.pending_receipt === 1, kurulum: s.setup_status }));
  }

  /** Onaya gelmemiş yarım taslaklar (son düzenleme sırası); `adli` değilse etiket yok. */
  taslaklar(adli: boolean): IntakeYarimTaslak[] {
    return yarimTaslaklar(this.b.db, this.#simdi, adli);
  }

  durum(oturumId: string): IntakeKayitDurumu {
    const s = this.#al(oturumId);
    const p = this.#onizleme(s);
    const hata = s.error_json ? JSON.parse(s.error_json) as Hata : undefined;
    const ikinciIs = p && ikinciIsKarari(p.teklif, hata?.kod);
    const makbuz = s.crm_ids_json ? JSON.parse(s.crm_ids_json) as ShowcaseMakbuz : null;
    const r = makbuz?.result;
    const kart = p && s.approval_id && s.payload_hash && s.status !== 'kaydedildi'
      ? { hash: s.payload_hash, onayId: s.approval_id,
          etkiler: p.teklif.proposal.publish ? ['db.canli', 'yayin'] as const : ['db.canli'] as const,
          niyet: p.teklif.intent, teklif: p.teklif, ...(p.proje ? { proje: p.proje } : {}) }
      : null;
    return {
      oturumId, revizyon: s.revision, asama: s.status, tekrar: s.pending_receipt === 1, kurulum: s.setup_status,
      ...(hata ? { hata } : {}), ...(ikinciIs ? { ikinciIs } : {}),
      ...(makbuz && r ? { makbuz: {
        id: makbuz.receipt_id, musteriId: r.customer_id, teklifId: r.proposal_id, projeDetayId: r.project_detail_id,
        odemeIdleri: r.payments.map(o => o.id), hizmetIdleri: r.services.map(h => h.id),
      } } : {}),
      ...(s.setup_status === 'hazir' && s.local_project_id ? { projeId: s.local_project_id } : {}),
      ...(kart ? { kart: { ...kart, etkiler: [...kart.etkiler] } } : {}),
    };
  }

  onayHazirla(g: IntakeOnayHazirlaParams): Promise<IntakeKayitDurumu> {
    return this.oturumlar.sirala(g.oturumId, () => this.#hazirla(g, g.niyet));
  }

  ikinciIs(g: IntakeIkinciIsParams): Promise<IntakeKayitDurumu> {
    return this.oturumlar.sirala(g.oturumId, async () => {
      const s = this.#al(g.oturumId);
      const p = this.#eslesme(g, s);
      if (!ikinciIsKarari(p.teklif, this.durum(g.oturumId).hata?.kod)) {
        throw new IpcHatasi('ikinci_is_yok', 'Bu kart ikinci iş kararı beklemiyor');
      }
      if (g.karar === 'vazgec') {
        this.b.db.tx(() => this.#kartKapat(g.oturumId, s, 'taslak', 'ret'));
        return this.durum(g.oturumId);
      }
      return this.#hazirla(p.secim, 'append_proposal_payments');
    });
  }

  onayReddet(g: IntakeM1aKaydetParams): Promise<IntakeKayitDurumu> {
    return this.oturumlar.sirala(g.oturumId, () => {
      const s = this.#al(g.oturumId);
      this.#eslesme(g, s);
      if (s.pending_receipt || s.status === 'kaydedildi') {
        throw new IpcHatasi('onay_gecersiz', 'Bu onayla kayıt işlemi başlatıldı');
      }
      this.b.db.tx(() => this.#kartKapat(g.oturumId, s, 'taslak', 'ret'));
      return this.durum(g.oturumId);
    });
  }

  kaydet(g: IntakeM1aKaydetParams): Promise<IntakeKayitDurumu> {
    return this.oturumlar.sirala(g.oturumId, () => this.#kaydet(g));
  }

  kurulumDene(oturumId: string): Promise<IntakeKayitDurumu> {
    return this.oturumlar.sirala(oturumId, async () => {
      const s = this.#al(oturumId);
      if (s.status !== 'kaydedildi') throw new IpcHatasi('crm_kaydi_yok', 'Önce Showcase kaydı tamamlanmalı');
      await this.#kur(oturumId, s);
      return this.durum(oturumId);
    });
  }

  #al(id: string): Satir {
    const s = this.b.db.get<Satir>('SELECT * FROM intake_session WHERE id = ?', id);
    if (!s) throw new IpcHatasi('oturum_yok', 'İş kabul oturumu bulunamadı');
    return s;
  }

  #onizleme(s: Satir): Onizleme | null {
    return s.preview_json === null ? null : JSON.parse(s.preview_json) as Onizleme;
  }

  #taslak(id: string): IntakeTaslagi {
    const k = this.#depo.al(id);
    if (!k) throw new IpcHatasi('oturum_yok', 'İş kabul oturumu bulunamadı');
    return k.taslak;
  }

  #kurumuDogrula(g: IntakeOnayHazirlaParams, t: IntakeTaslagi) {
    const kurum = t.kurum.deger;
    if (g.kurumId !== MEANVAL || kurum?.secim !== MEANVAL || (kurum.kurumId && kurum.kurumId !== MEANVAL)) {
      throw new IpcHatasi('showcase_kurum_sabit', 'Showcase kaydı için Meanval kurumunu doğrulayın');
    }
  }

  async #hazirla(g: IntakeOnayHazirlaParams, niyet: ShowcaseIntake['intent']): Promise<IntakeKayitDurumu> {
    const id = g.oturumId;
    const s = this.#al(id);
    if (s.status === 'kaydedildi') return this.durum(id);
    const t = this.#taslak(id);
    this.#kurumuDogrula(g, t);
    const hedef = this.b.crm.hedef();
    const onceki = this.#onizleme(s);
    const configOzeti = showcaseBagiAl(this.b.config, hedef);
    this.#makbuzHedefiniDogrula(s, onceki, hedef, configOzeti);
    if (!configOzeti || !hedef) throw new IpcHatasi('crm_erisim_yok', 'Onaylı Meanval Showcase bağlantısını doğrulayın');
    const ayniSecim = onceki?.teklif.intent === niyet && JSON.stringify(onceki.secim) === JSON.stringify(g);
    const kararGerekli = s.status === 'hata' && kesinGirdiReddiMi(this.durum(id).hata?.httpDurum);
    if (s.status !== 'onizleme' && !kararGerekli && ayniSecim && onceki.configOzeti === configOzeti &&
        (onceki.crmHedefi === undefined || onceki.crmHedefi === hedef)) return this.durum(id);
    if (s.pending_receipt && !ayniSecim) {
      throw new IpcHatasi('makbuz_bekliyor', 'Yeni kayıt kararı öncesinde ilk Showcase makbuzunu alın');
    }

    const revizyon = s.revision + (onceki && !s.pending_receipt ? 1 : 0);
    const simdi = this.#simdi;
    const teklif = s.pending_receipt && onceki ? onceki.teklif : kayitOnizle(t, g, niyet, revizyon, simdi);
    const veri = this.b.config.etkinYapilandirma();
    const projeler = veri?.projeler ?? {};
    const proje = s.pending_receipt && onceki ? onceki.proje
      : niyet === 'is_kabul' ? intakeProjesiniHazirla(id, t, simdi, new Set(Object.keys(projeler)), projeKokuDizini(veri)) : null;
    if (proje && !s.pending_receipt) {
      const panel = proje.veri.canli?.coolify?.panel;
      if (panel && !veri?.ortamlar?.coolify?.some(p => p.id === panel && p.kurum === MEANVAL)) {
        throw new IntakeOnizlemeHatasi('coolify_hedefi_gecersiz', ['coolifyHedefi']);
      }
      if (!veri || Object.hasOwn(projeler, proje.id) ||
          !OfisYamlSemasi.safeParse({ ...veri, projeler: { ...projeler, [proje.id]: proje.veri } }).success) {
        throw new IntakeOnizlemeHatasi('proje_gecersiz', ['proje']);
      }
    }
    const onizleme = { secim: g, teklif, proje, configOzeti, crmHedefi: hedef };
    const hash = createHash('sha256').update(JSON.stringify(onizleme)).digest('base64url');
    const onayId = randomUUID();
    this.b.db.run("UPDATE intake_session SET status = 'onizleme', updated_at = ? WHERE id = ?", simdi, id);
    try {
      await this.b.ciktilar.onizlemeYaz(id, teklif);
    } catch {
      this.b.db.run('UPDATE intake_session SET status = ?, updated_at = ? WHERE id = ?', s.status, this.#simdi, id);
      throw new IpcHatasi('onizleme_yazilamadi', 'Yerel teklif çıktısı yazılamadı');
    }
    this.b.db.tx(() => {
      if (s.approval_id) this.#onayiDegistir(s.approval_id, 'expired');
      this.b.db.run(`
        INSERT INTO approval (id, kind, action_type, summary, input_json, status, requested_at)
        VALUES (?, 'dis_eylem', 'db.canli', ?, ?, 'bekliyor', ?)
      `, onayId, teklif.proposal.publish ? 'Showcase yazımı ve teklif yayını' : 'Showcase yazımı',
      JSON.stringify({ oturumId: id, revizyon, hash, etkiler: teklif.proposal.publish ? ['db.canli', 'yayin'] : ['db.canli'] }), simdi);
      this.b.db.run(`
        UPDATE intake_session SET status = 'onay_bekliyor', revision = ?, mutation_key = ?, payload_hash = ?,
          approval_id = ?, preview_json = ?, error_json = NULL, updated_at = ? WHERE id = ?
      `, revizyon, teklif.mutation_key, hash, onayId, JSON.stringify(onizleme), simdi, id);
    });
    return this.durum(id);
  }

  #makbuzHedefiniDogrula(s: Satir, p: Onizleme | null, hedef: string | null, configOzeti: string | null): void {
    if (!s.pending_receipt) return;
    // Eski kartta hedef ayrı saklanmadı; ilk onaylı YAML özeti aynıysa hedef kanıtlanabilir.
    const eslesir = hedef !== null && p !== null && (p.crmHedefi === undefined ? p.configOzeti === configOzeti : p.crmHedefi === hedef);
    if (!eslesir) {
      throw new IpcHatasi('makbuz_hedefi_gecersiz', 'Bekleyen makbuz için ilk Showcase bağlantısı gerekli');
    }
  }

  #eslesme(g: IntakeM1aKaydetParams, s: Satir): Onizleme {
    this.#kartKimliginiDogrula(g, s);
    const p = this.#onizleme(s);
    if (!p) throw new IpcHatasi('onizleme_bayat', 'Önizleme ve onay kartını yenileyin');
    return p;
  }

  #kartKimliginiDogrula(g: IntakeM1aKaydetParams, s: Satir) {
    if (s.approval_id !== g.onayId || s.payload_hash !== g.hash || s.revision !== g.revizyon) {
      throw new IpcHatasi('onizleme_bayat', 'Önizleme ve onay kartını yenileyin');
    }
  }

  #onayiDegistir(id: string, durum: 'izin' | 'expired' | 'ret') {
    this.b.db.run(
      "UPDATE approval SET status = ?, resolved_at = ? WHERE id = ? AND status IN ('bekliyor', 'izin')",
      durum, this.#simdi, id,
    );
  }

  #kartKapat(id: string, s: Satir, asama: IntakeKayitAsamasi, onay: 'expired' | 'ret') {
    if (s.approval_id) this.#onayiDegistir(s.approval_id, onay);
    this.b.db.run(`
      UPDATE intake_session SET status = ?, revision = revision + 1, mutation_key = NULL, approval_id = NULL,
        payload_hash = NULL, preview_json = NULL, error_json = NULL, updated_at = ? WHERE id = ?
    `, asama, this.#simdi, id);
  }

  async #kaydet(g: IntakeM1aKaydetParams): Promise<IntakeKayitDurumu> {
    const id = g.oturumId;
    const s = this.#al(id);
    if (s.status === 'kaydedildi') {
      this.#kartKimliginiDogrula(g, s);
      return this.durum(id);
    }
    const p = this.#eslesme(g, s);
    if (s.status === 'hata' || (s.status === 'onizleme' && !s.pending_receipt)) {
      throw new IpcHatasi('karar_gerekli', 'Kayıt için yeni bir kullanıcı kararı gerekiyor');
    }
    this.#kurumuDogrula(p.secim, this.#taslak(id));
    const hedef = this.b.crm.hedef();
    const configOzeti = showcaseBagiAl(this.b.config, hedef);
    this.#makbuzHedefiniDogrula(s, p, hedef, configOzeti);
    if (hedef === null || configOzeti !== p.configOzeti || (p.crmHedefi !== undefined && p.crmHedefi !== hedef)) {
      if (!s.pending_receipt) this.b.db.tx(() => this.#kartKapat(id, s, 'taslak', 'expired'));
      throw new IpcHatasi('onizleme_bayat', 'Meanval Showcase bağlantısı veya yapılandırma değişti');
    }
    this.b.db.tx(() => {
      const onay = this.b.db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', g.onayId)?.status;
      if (onay !== 'bekliyor' && !(onay === 'izin' && (s.pending_receipt || s.status === 'taslak'))) {
        throw new IpcHatasi('onay_gecersiz', 'Kayıt onayı geçersiz');
      }
      this.#onayiDegistir(g.onayId, 'izin');
      this.b.db.run(`
        UPDATE intake_session SET status = 'kaydediliyor', pending_receipt = 1, preview_json = ?, updated_at = ? WHERE id = ?
      `, JSON.stringify({ ...p, crmHedefi: hedef }), this.#simdi, id);
    });

    const gecerliMi = () => this.b.crm.hedef() === hedef && showcaseBagiAl(this.b.config, hedef) === p.configOzeti;
    const yanit = await this.b.crm.intakeYaz(p.teklif, gecerliMi);
    if (!yanit.ok) {
      this.#basarisiz(id, s, yanit);
      return this.durum(id);
    }
    this.b.db.run(`
      UPDATE intake_session SET status = 'kaydedildi', pending_receipt = 0, crm_ids_json = ?,
        setup_status = ?, local_project_id = ?, error_json = NULL, updated_at = ? WHERE id = ?
    `, JSON.stringify(yanit.veri), p.proje ? 'proje_kurulumu_bekliyor' : 'yok', p.proje?.id ?? null, this.#simdi, id);
    await this.#kur(id, this.#al(id));
    return this.durum(id);
  }

  #basarisiz(id: string, s: Satir, yanit: Extract<ShowcaseSonuc<ShowcaseMakbuz>, { ok: false }>) {
    const { kod, httpDurum, istekId, tekrarSonraSn } = yanit;
    const hata = {
      kod, httpDurum, istekId, tekrarSonraSn,
      ...(httpDurum === 409 ? {
        onerilenMusteriId: yanit.ayrinti?.existing_customer_id,
        mevcutProjeDetayId: yanit.ayrinti?.project_detail_id,
      } : {}),
    };
    const kesinRet = httpDurum === 409 || kesinGirdiReddiMi(httpDurum);
    const belirsiz = yanit.belirsiz || (s.pending_receipt === 1 && !kesinRet);
    this.b.db.tx(() => {
      if (kod === 'onizleme_bayat' && !belirsiz) this.#kartKapat(id, s, 'taslak', 'expired');
      this.b.db.run(`
        UPDATE intake_session SET status = ?, pending_receipt = ?, error_json = ?, updated_at = ? WHERE id = ?
      `, belirsiz || yanit.erisimYok || kod === 'onizleme_bayat' ? 'taslak' : 'hata',
      Number(belirsiz), JSON.stringify(hata), this.#simdi, id);
    });
  }

  async #kur(id: string, s: Satir) {
    const p = this.#onizleme(s);
    if (s.setup_status !== 'proje_kurulumu_bekliyor' || !p?.proje || !s.crm_ids_json) return;
    try {
      const hedef = this.b.crm.hedef();
      const configOzeti = showcaseBagiAl(this.b.config, hedef);
      if (!configOzeti || (p.crmHedefi === undefined ? p.configOzeti !== configOzeti : p.crmHedefi !== hedef)) {
        throw new Error('Showcase bağlantısı değişti');
      }
      const makbuz = JSON.parse(s.crm_ids_json) as ShowcaseMakbuz;
      await this.b.ciktilar.projeDokumaniYaz(id, this.#taslak(id), makbuz);
      await intakeProjesiniYaz(this.b.config, p.proje);
      this.b.db.run("UPDATE intake_session SET setup_status = 'hazir', error_json = NULL, updated_at = ? WHERE id = ?",
        this.#simdi, id);
      try { this.b.teslim?.(p.proje.id); } catch { /* sahne olayı kaydı bozmaz */ }
    } catch {
      this.b.db.run('UPDATE intake_session SET error_json = ?, updated_at = ? WHERE id = ?',
        JSON.stringify({ kod: 'proje_kurulumu_bekliyor' }), this.#simdi, id);
    }
  }
}

function kesinGirdiReddiMi(durum: number | undefined): boolean {
  return durum !== undefined && [400, 404, 413, 422].includes(durum);
}
