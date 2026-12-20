// Olay akışı → karakter ve proje görsel durumu (plan §12.1 madde 2, §12.7). Zamanlama yönetmendedir.
import type { KosuOlayTuru, Olay } from '@ofis/contracts';
import { IPUCU_METNI, SABIT_BALON, aracBalonu, dagitimBalonu, gorevBalonu, limitBalonu, onayBalonu } from './balon.js';
import type { KarakterIstegi, ModelCiktisi, ProjeYasami } from './cikti.js';
import { gosterim } from './gorsel.js';
import type { GorselDurum, Gosterim, Konum } from './gorsel.js';
import { terminalSahnesi, type TerminalSahneDurumu, type TerminalSahneGirdisi } from './terminal.js';
import { ilkAdimCalisani, kayitGizliMi, limitHatasiMi, metin, sayi, yasamMi } from './yuk.js';
import { SAGLAYICI_ADI, ZIYARETCI_IDLERI, Ziyaretciler, saglayiciMi, ziyaretciMi } from './ziyaretci.js';
import type { ZiyaretciBilgisi } from './ziyaretci.js';

const BASLADI_BALON_MS = 2000;
const BITTI_MS = 3000;
const DEVIR_MS = 3000;
const ZIYARETCI_BALON_MS = 2500;
const DOSYA_BALON_MS = 2500;
/** Bitmiş koşudan sonra gelen artefakt olayı üreticisini bulabilsin (artefaktlar koşu sonrası toplanır). */
const SON_KOSU_SAYISI = 64;
const CALISAN_UYGULAMA: ReadonlySet<string> = new Set(['hazir', 'saglikli', 'basliyor', 'yanitsiz']);
export interface SahneModeliSecenekleri {
  readonly gmId: string;
  /** Rol çalışanları (masada sabit). */
  readonly calisanlar: readonly string[];
  /** Yerel projeler: sorumlu karakterin kimliği proje kimliğidir. */
  readonly projeler: ReadonlyArray<{ readonly id: string; readonly durum: ProjeYasami }>;
  /** Başlangıçta etkin koşusu olan çalışanlar (host `sahne.yerlesim.calisiyor`; kayıt modunda yalnız `is`). */
  readonly calisiyor?: readonly string[] | undefined;
  readonly kayitModu?: boolean | undefined;
  readonly saatDilimi?: string | undefined;
  /** Girdi yenilenince canlı durumu devralınan önceki model (bulgu 10); kayıt modu farklıysa yok sayılır. */
  readonly onceki?: SahneModeli | undefined;
}

interface KarakterKaydi {
  etkinlik: GorselDurum;
  kosuId: string | null;
  onayOncesi: GorselDurum | null;
  /** Limitte kahve köşesine yürüdü; bir sonraki etkinlikte koltuğuna döner (M12). */
  kahvede: boolean;
}

export interface ProjeGorunumu {
  readonly yasam: ProjeYasami;
  readonly uygulamaPort: number | null;
  readonly ipucu: string | null;
}
export class SahneModeli {
  readonly #gmId: string;
  readonly #kayitModu: boolean;
  readonly #saatDilimi: string;
  readonly #karakterler = new Map<string, KarakterKaydi>();
  readonly #projeler = new Map<string, { yasam: ProjeYasami; uygulamaPort: number | null; ipucu: string | null }>();
  readonly #kosular = new Map<string, string>();
  readonly #sonKosular = new Map<string, string>();
  readonly #gizli = new Set<string>();
  #ziyaretciler = new Ziyaretciler();
  #terminal: TerminalSahneDurumu = new Map();

  constructor(s: SahneModeliSecenekleri) {
    this.#gmId = s.gmId;
    this.#kayitModu = s.kayitModu === true;
    this.#saatDilimi = s.saatDilimi ?? 'Europe/Istanbul';
    for (const id of [s.gmId, ...s.calisanlar, ...ZIYARETCI_IDLERI]) this.#karakterler.set(id, { etkinlik: 'bosta', kosuId: null, onayOncesi: null, kahvede: false });
    for (const p of s.projeler) {
      this.#projeler.set(p.id, { yasam: p.durum, uygulamaPort: null, ipucu: null });
      this.#karakterler.set(p.id, { etkinlik: 'bosta', kosuId: null, onayOncesi: null, kahvede: false });
    }
    for (const id of s.calisiyor ?? []) {
      const k = !ziyaretciMi(id) ? this.#karakterler.get(id) : undefined;
      if (k) k.etkinlik = 'dusunuyor';
    }
    if (s.onceki && s.onceki.#kayitModu === this.#kayitModu) this.#devral(s.onceki);
  }

  /** Yeni girdide de olan karakter/projelerin canlı durumu ve etkin koşu eşlemeleri taşınır; gerisi düşer. */
  #devral(o: SahneModeli): void {
    for (const [id, k] of o.#karakterler) {
      const y = this.#karakterler.get(id);
      if (y && (k.kosuId !== null || k.etkinlik !== 'bosta')) Object.assign(y, k);
    }
    for (const [runId, id] of o.#kosular) if (this.#karakterler.has(id)) this.#kosular.set(runId, id);
    for (const [runId, id] of o.#sonKosular) if (this.#karakterler.has(id)) this.#sonKosular.set(runId, id);
    for (const [id, p] of o.#projeler) {
      const y = this.#projeler.get(id);
      if (y) Object.assign(y, { uygulamaPort: p.uygulamaPort, ipucu: p.ipucu });
    }
    for (const g of o.#gizli) this.#gizli.add(g);
    this.#ziyaretciler = o.#ziyaretciler;
    this.#terminal = o.#terminal;
  }
  get terminal(): TerminalSahneDurumu { return this.#terminal; }
  terminalUygula(cerceve: TerminalSahneGirdisi, saat: () => number = Date.now): TerminalSahneDurumu {
    if (!this.#kayitModu) this.#terminal = terminalSahnesi(this.#terminal, { ...cerceve, saat });
    return this.#terminal;
  }

  get gmId(): string { return this.#gmId; }
  karakterIdleri(): string[] { return [...this.#karakterler.keys()]; }
  proje(id: string): ProjeGorunumu | undefined {
    const p = this.#projeler.get(id);
    return p ? { ...p } : undefined;
  }

  /** Girişteki terminalde bekleyen dış CLI ziyaretçisi (yuva boşsa undefined). */
  ziyaretci(id: string): ZiyaretciBilgisi | undefined {
    return this.#ziyaretciler.bilgi(id);
  }

  /** İlk sahne görünümü: host anlığından çalışıyor gelenler etkin, diğerleri dinlenme. */
  baslangic(id: string): Gosterim {
    const k = this.#karakterler.get(id);
    return k && k.etkinlik !== 'bosta' ? gosterim(k.etkinlik, this.#konum(id)) : this.dinlenme(id);
  }

  /** Karakterin koşu yokken görünümü: salonda kanepe, arşivde çizilmez; boş ziyaretçi yuvası çizilmez. */
  dinlenme(id: string): Gosterim {
    if (ziyaretciMi(id)) return this.#ziyaretciler.bilgi(id) ? gosterim('komut', 'giris') : gosterim('bosta', 'gizli');
    const yasam = this.#projeler.get(id)?.yasam;
    if (yasam === 'beklemede') return gosterim('salonda', 'kanepe');
    if (yasam === 'arsiv') return gosterim('bosta', 'gizli');
    return gosterim('bosta', 'masa');
  }

  #konum(id: string): Konum {
    if (ziyaretciMi(id)) return 'giris';
    if (this.#karakterler.get(id)?.kahvede === true) return 'kahve';
    const yasam = this.#projeler.get(id)?.yasam;
    if (yasam === 'beklemede') return 'kanepe';
    if (yasam === 'arsiv') return 'okuma';
    return 'masa';
  }

  #istek(id: string, durum: GorselDurum, balon: string | null, ek: Partial<Omit<KarakterIstegi, 'tur' | 'karakterId' | 'gosterim'>> = {}, siraNo: number | null = null): KarakterIstegi {
    const k = this.#karakterler.get(id);
    if (k) k.etkinlik = durum;
    // Kahve köşesindeki karakter yeni bir etkinlikte koltuğuna yürür.
    const donus = k?.kahvede === true && durum !== 'limit' && ek.yuruyus === undefined;
    if (k && donus) k.kahvede = false;
    const yuru: Partial<KarakterIstegi> = donus ? { yuruyus: { tur: 'koltuk' } } : {};
    return { tur: 'karakter', karakterId: id, gosterim: gosterim(durum, this.#konum(id), balon, siraNo), ...ek, ...yuru };
  }

  /** Limit: masadaki karakter kahve köşesine yürür (yalnız ana ofis ve pod; salon/arşiv yerinde kalır). */
  #limit(id: string, balon: string): KarakterIstegi {
    const k = this.#karakterler.get(id);
    if (k && !k.kahvede && this.#konum(id) === 'masa') {
      k.kahvede = true;
      return this.#istek(id, 'limit', balon, { yuruyus: { tur: 'kahve' } });
    }
    return this.#istek(id, 'limit', balon);
  }

  uygula(olay: Olay): ModelCiktisi[] {
    if (this.#kayitModu && kayitGizliMi(olay as Record<string, unknown>, this.#gizli)) return [];
    switch (olay.type) {
      case 'started':
      case 'text':
      case 'reasoning':
      case 'tool_use':
      case 'waiting_permission':
      case 'permission_resolved':
      case 'rate_limit':
      case 'done':
      case 'error': {
        const id = this.#kosular.get(olay.runId) ?? (olay.type === 'rate_limit' ? this.#sonKosular.get(olay.runId) : undefined);
        return id === undefined ? [] : this.#kosuOlayi(id, olay);
      }
      case 'usage': case 'bilgi':
        return [];
      default:
        return this.#ofisOlayi(olay);
    }
  }

  #kosuOlayi(id: string, olay: Extract<Olay, { type: Exclude<KosuOlayTuru, 'usage' | 'bilgi'> }>): ModelCiktisi[] {
    const k = this.#karakterler.get(id);
    if (!k) return [];
    switch (olay.type) {
      case 'started':
        return [this.#istek(id, 'basladi', k.etkinlik === 'basladi' ? null : 'Göreve başladı', { balonMs: BASLADI_BALON_MS })];
      case 'reasoning':
        return [this.#istek(id, 'dusunuyor', SABIT_BALON.dusunuyor)];
      case 'text':
        // Araç olayı vermeyen sağlayıcı: yalnız başlangıçtan sonra "çalışıyor".
        return k.etkinlik === 'basladi' || k.etkinlik === 'kuyrukta' ? [this.#istek(id, 'dusunuyor', SABIT_BALON.calisiyor)] : [];
      case 'tool_use': {
        if (olay.phase !== 'start') return [];
        const b = aracBalonu(olay.kind, olay.ad, olay.ozet, this.#kayitModu);
        return [this.#istek(id, b.durum, b.balon)];
      }
      case 'waiting_permission':
        k.onayOncesi = k.etkinlik;
        return [this.#istek(id, 'onay_bekliyor', onayBalonu(olay.tur))];
      case 'permission_resolved': {
        const onceki = k.onayOncesi ?? 'dusunuyor';
        k.onayOncesi = null;
        return [this.#istek(id, onceki, olay.uzak === true ? "claude.ai'de cevaplandı" : null)];
      }
      case 'rate_limit':
        return olay.status === 'rejected' && (k.kosuId ?? olay.runId) === olay.runId ? [this.#limit(id, limitBalonu(olay.resetsAt, this.#saatDilimi))] : [];
      case 'done':
        return this.#kosuBitti(id, 'bitti', SABIT_BALON.bitti);
      case 'error':
        return this.#kosuBitti(id, 'hata', SABIT_BALON.hata, k.etkinlik === 'limit' || limitHatasiMi(olay));
    }
  }

  #kosuBitti(id: string, durum: 'bitti' | 'hata' | 'kesildi', balon: string, limit = false): ModelCiktisi[] {
    const k = this.#karakterler.get(id);
    if (k?.kosuId) {
      this.#kosular.delete(k.kosuId);
      this.#sonKosular.set(k.kosuId, id);
      if (this.#sonKosular.size > SON_KOSU_SAYISI) this.#sonKosular.delete(this.#sonKosular.keys().next().value ?? '');
      k.kosuId = null;
    }
    if (durum === 'hata' && limit) return k?.etkinlik === 'limit' ? [] : [this.#limit(id, limitBalonu(undefined, this.#saatDilimi))];
    const istek = this.#istek(id, durum, balon, durum === 'bitti' ? { sureMs: BITTI_MS, sonra: this.dinlenme(id) } : {});
    if (durum === 'bitti' && k) k.etkinlik = 'bosta';
    return [istek];
  }

  #kosuBagla(id: string, runId: string | undefined): void {
    const k = this.#karakterler.get(id);
    if (!k || runId === undefined) return;
    if (k.kosuId !== null && k.kosuId !== runId) this.#kosular.delete(k.kosuId);
    k.kosuId = runId;
    this.#kosular.set(runId, id);
  }

  #ofisOlayi(olay: Record<string, unknown> & { type: string }): ModelCiktisi[] {
    const calisanId = metin(olay, 'calisanId');
    const projeId = metin(olay, 'projeId');
    switch (olay.type) {
      case 'adim.kuyrukta':
        if (calisanId === undefined || !this.#karakterler.has(calisanId)) return [];
        this.#kosuBagla(calisanId, metin(olay, 'runId'));
        return [this.#istek(calisanId, 'kuyrukta', null, {}, sayi(olay, 'sira') ?? null)];
      case 'adim.basladi':
      case 'gorev.basladi': {
        if (calisanId === undefined || !this.#karakterler.has(calisanId)) return [];
        this.#kosuBagla(calisanId, metin(olay, 'runId'));
        return olay.type === 'adim.basladi' && olay['ozet'] !== undefined
          ? [this.#istek(calisanId, 'basladi', gorevBalonu(olay['ozet'], this.#kayitModu), { balonMs: BASLADI_BALON_MS })]
          : [];
      }
      case 'adim.bitti':
      case 'gorev.bitti': {
        if (calisanId === undefined) return [];
        const k = this.#karakterler.get(calisanId);
        return k && k.kosuId === null && k.etkinlik !== 'bosta' ? this.#kosuBitti(calisanId, 'bitti', SABIT_BALON.bitti) : [];
      }
      case 'adim.hata':
      case 'gorev.hata':
      case 'gorev.iptal': {
        if (calisanId === undefined || !this.#karakterler.has(calisanId)) return [];
        const kesildi = olay['neden'] === 'interrupted' || olay['neden'] === 'iptal' || olay.type === 'gorev.iptal';
        return this.#kosuBitti(calisanId, kesildi ? 'kesildi' : 'hata', kesildi ? SABIT_BALON.kesildi : SABIT_BALON.hata, limitHatasiMi(olay));
      }
      case 'plan.hazir':
        return this.#planHazir(olay);
      case 'adim.devir': {
        const hedef = metin(olay, 'hedefCalisanId');
        if (calisanId === undefined || hedef === undefined || !this.#karakterler.has(calisanId)) return [];
        return [
          this.#istek(calisanId, 'devir', SABIT_BALON.devir, { sureMs: DEVIR_MS, sonra: this.dinlenme(calisanId) }),
          { tur: 'efekt', efekt: { tur: 'isik-izi', kaynak: calisanId, hedef } },
        ];
      }
      case 'proje.durum':
        return projeId === undefined ? [] : this.#projeTasindi(projeId, metin(olay, 'durum'));
      case 'intake.teslim':
        return this.#dosyaTeslimi(calisanId, metin(olay, 'hedefCalisanId'), projeId);
      case 'ziyaretci.geldi':
      case 'ziyaretci.gitti': {
        const saglayici = olay['saglayici'];
        if (!saglayiciMi(saglayici)) return [];
        const z: ZiyaretciBilgisi = { saglayici, projeId: projeId ?? null };
        return olay.type === 'ziyaretci.geldi' ? this.#ziyaretciGeldi(z) : this.#ziyaretciGitti(z);
      }
      case 'artifact.created':
        return this.#artefakt(olay, calisanId, projeId);
      case 'calistir.durum': {
        const p = projeId === undefined ? undefined : this.#projeler.get(projeId);
        if (!p || projeId === undefined) return [];
        const durum = metin(olay, 'durum') ?? '';
        p.uygulamaPort = CALISAN_UYGULAMA.has(durum) ? (sayi(olay, 'port') ?? null) : null;
        return [{ tur: 'efekt', efekt: { tur: 'uygulama', projeId, port: p.uygulamaPort } }];
      }
      case 'proje.ipucu': {
        const p = projeId === undefined ? undefined : this.#projeler.get(projeId);
        if (!p || projeId === undefined) return [];
        p.ipucu = IPUCU_METNI[metin(olay, 'kural') ?? ''] ?? null;
        return [{ tur: 'efekt', efekt: { tur: 'ipucu', projeId, metin: p.ipucu } }];
      }
      default:
        return [];
    }
  }

  /**
   * İş Kabul kaydı sonrası teslim (M7): İş Kabul çalışanı dosyayla sorumlunun masasına/poduna yürür ve döner.
   * Yalnız görsel; host DB yazımı bu yürüyüşü beklemez. Hedef bilinmiyorsa projenin sorumlusu (proje kimliği).
   */
  #dosyaTeslimi(kaynak: string | undefined, hedefHam: string | undefined, projeId: string | undefined): ModelCiktisi[] {
    if (kaynak === undefined || !this.#karakterler.has(kaynak) || ziyaretciMi(kaynak)) return [];
    const hedef = [hedefHam, projeId].find((id) => id !== undefined && id !== kaynak && this.#karakterler.has(id) && !ziyaretciMi(id));
    if (hedef === undefined) return [];
    const k = this.#karakterler.get(kaynak);
    if (k) k.etkinlik = 'bosta';
    const cikti: ModelCiktisi[] = [
      {
        tur: 'karakter', karakterId: kaynak, gosterim: gosterim('dosya_teslim', 'yolda', SABIT_BALON.dosyaTeslim),
        yuruyus: { tur: 'teslim', calisanId: hedef }, donus: true, sonra: this.dinlenme(kaynak),
      },
      { tur: 'teslim', gmId: kaynak, hedefId: hedef },
    ];
    // Boştaki sorumlu dosya gelince kısa bir balon gösterir (teslim kapısı varışa dek bekletir).
    const dinlenme = this.dinlenme(hedef);
    if (this.#karakterler.get(hedef)?.etkinlik === 'bosta' && dinlenme.konum !== 'gizli') {
      cikti.push({ tur: 'karakter', karakterId: hedef, gosterim: { ...dinlenme, balon: SABIT_BALON.dosyaGeldi }, balonMs: DOSYA_BALON_MS });
    }
    return cikti;
  }

  #ziyaretciGeldi(z: ZiyaretciBilgisi): ModelCiktisi[] {
    const yuva = this.#ziyaretciler.geldi(z);
    return yuva === null ? [] : this.#ziyaretciGeldiYuva(yuva, z);
  }

  #ziyaretciGitti(z: ZiyaretciBilgisi): ModelCiktisi[] {
    const s = this.#ziyaretciler.gitti(z);
    if (s === null) return [];
    if (s.yeni !== null) return this.#ziyaretciGeldiYuva(s.yuva, s.yeni);
    const k = this.#karakterler.get(s.yuva);
    if (k) k.etkinlik = 'bosta';
    return [{ tur: 'karakter', karakterId: s.yuva, gosterim: gosterim('bosta', 'gizli') }];
  }

  #ziyaretciGeldiYuva(yuva: string, z: ZiyaretciBilgisi): ModelCiktisi[] {
    return [this.#istek(yuva, 'komut', `Dış CLI · ${SAGLAYICI_ADI[z.saglayici]}`, { balonMs: ZIYARETCI_BALON_MS })];
  }

  /** Resim çıktısı (M4 kabul 4): üreten karakter olaydaki çalışan, koşu ya da proje sorumlusundan bulunur. */
  #artefakt(olay: Record<string, unknown>, calisanId: string | undefined, projeId: string | undefined): ModelCiktisi[] {
    const kind = metin(olay, 'kind');
    if (kind !== 'image' && kind !== 'svg') return [];
    const runId = metin(olay, 'runId');
    const kosan = runId === undefined ? undefined : (this.#kosular.get(runId) ?? this.#sonKosular.get(runId));
    const uretici = [calisanId, kosan, projeId].find((id) => id !== undefined && this.#karakterler.has(id) && !ziyaretciMi(id));
    if (uretici === undefined) return [];
    const cikti: ModelCiktisi[] = [{ tur: 'efekt', efekt: { tur: 'artefakt', karakterId: uretici, artifactId: metin(olay, 'artifactId') ?? '', kind } }];
    const dinlenme = this.dinlenme(uretici);
    if (this.#karakterler.get(uretici)?.etkinlik === 'bosta' && dinlenme.konum !== 'gizli') {
      cikti.push({ tur: 'karakter', karakterId: uretici, gosterim: { ...dinlenme, balon: SABIT_BALON.resimHazir }, balonMs: DOSYA_BALON_MS });
    }
    return cikti;
  }

  #planHazir(olay: Record<string, unknown>): ModelCiktisi[] {
    const hedef = metin(olay, 'hedefCalisanId') ?? ilkAdimCalisani(olay['adimlar']);
    const gm = this.#gmId;
    if (hedef === undefined || !this.#karakterler.has(hedef)) {
      return [this.#istek(gm, 'dagitim', dagitimBalonu(this.#kayitModu), { sureMs: 2000, sonra: this.dinlenme(gm) })];
    }
    const k = this.#karakterler.get(gm);
    if (k) k.etkinlik = 'bosta';
    return [
      { tur: 'karakter', karakterId: gm, gosterim: gosterim('dagitim', 'yolda', dagitimBalonu(this.#kayitModu)), yuruyus: { tur: 'teslim', calisanId: hedef }, donus: true, sonra: this.dinlenme(gm) },
      { tur: 'teslim', gmId: gm, hedefId: hedef },
    ];
  }

  #projeTasindi(projeId: string, hedefHam: string | undefined): ModelCiktisi[] {
    const p = this.#projeler.get(projeId);
    if (!p || !yasamMi(hedefHam) || p.yasam === hedefHam) return [];
    const onceki = p.yasam;
    p.yasam = hedefHam;
    const cikti: ModelCiktisi[] = [];
    const efekt = (tur: 'pod-kur' | 'pod-kaldir' | 'kutu-belir' | 'kutu-son'): void => {
      cikti.push({ tur: 'efekt', efekt: { tur, projeId } });
    };
    if (hedefHam === 'gecici') efekt('pod-kur');
    if (onceki === 'arsiv') efekt('kutu-son');
    const sonra = this.dinlenme(projeId);
    if (hedefHam === 'arsiv') {
      cikti.push({ tur: 'karakter', karakterId: projeId, gosterim: gosterim('arsive_giris', 'yolda', SABIT_BALON.arsiveGiris), yuruyus: { tur: 'arsiv-kapisi' }, sonra });
      efekt('kutu-belir');
    } else {
      const durum: GorselDurum = onceki === 'arsiv' ? 'arsivden_cikis' : 'tasiniyor';
      const balon = onceki === 'arsiv' ? SABIT_BALON.arsivdenCikis
        : hedefHam === 'beklemede' ? SABIT_BALON.salona
          : hedefHam === 'gecici' ? SABIT_BALON.geciciye : SABIT_BALON.anaOfise;
      cikti.push({ tur: 'karakter', karakterId: projeId, gosterim: gosterim(durum, 'yolda', balon), yuruyus: { tur: 'yer', projeId, yasam: hedefHam }, sonra });
    }
    if (onceki === 'gecici') efekt('pod-kaldir');
    const k = this.#karakterler.get(projeId);
    if (k) k.etkinlik = 'bosta';
    return cikti;
  }
}
