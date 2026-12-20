// Yeni proje önerisi ve onaylı oluşturma akışı (proje.yeniOner / proje.yeniKarar).
// Sert kural: ofis.yaml yazımı her zaman `approval` kaydı (`kind='plan'`, `action_type='proje_ekle'`) üzerinden
// onaylanır; onayda klasör 0700 açılır, `ConfigYazici.projeEkle` `beklenenOzet`le yazar, iş `terminal.isVer`'e gider.
// Prompt metni ve ekler SQLite'a/loga yazılmaz, yalnız bellekte bekler.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { chmod } from 'node:fs/promises';
import { stringify } from 'yaml';
import {
  ProjeYeniKararParamsSemasi, ProjeYeniOnerParamsSemasi, TERMINAL_HATA_KODLARI as K,
  type OfisYaml, type ProjeTanimi, type ProjeYeniKararParams, type ProjeYeniKararSonucu,
  type ProjeYeniOnerParams, type ProjeYeniOnerSonucu, type TerminalIsVerParams, type TerminalIsVerSonucu,
} from '@ofis/contracts';
import { ConfigYazimHatasi } from '../config/yazici.js';
import type { ConfigYukleyici } from '../config/yukleyici.js';
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OfisYamlBagi } from '../showcase/bag.js';
import { bosKlasorleriGeriAl, icindeMi, ilkEksikDizin, kanonikYol } from '../yasam/yol.js';
import { konuSlug } from './calismaAlani.js';
import {
  kayitliAktifKurumMu, varsayilanProjeKurumu, yeniProjeKlasoruAc, yeniProjeKlasoruIncele, type YeniProjeKlasorIncelemesi,
} from './yeniProjeKlasor.js';

export {
  kayitliAktifKurumMu, varsayilanProjeKurumu, yeniProjeIdCoz, yeniProjeIdGecerliMi, yeniProjeKlasoruIncele,
  type YeniProjeKlasorIncelemesi, type YeniProjeKlasorSecenekleri,
} from './yeniProjeKlasor.js';

export interface YeniProjeSecenekleri {
  db: Db;
  bag: OfisYamlBagi;
  yukleyici?: Pick<ConfigYukleyici, 'yukle'> | null;
  configDegisti?: () => void;
  isVer: (p: TerminalIsVerParams) => Promise<TerminalIsVerSonucu>;
  kayitModuAcik: () => boolean;
  veriDizini?: string;
  ev?: string;
  saat?: () => number;
  idUret?: () => string;
}

interface BekleyenYeniProje {
  id: string;
  ad: string;
  kurum: string;
  klasorYolu: string;
  klasorVar: boolean;
  klasorBosDegil: boolean;
  hash: string;
  beklenenOzet: string;
  soru: string;
  hesapId?: string;
  ekler?: readonly string[];
}

/** `ofis.yaml`'a eklenecek proje bloğunun okunur fark önizlemesi. */
export function ofisYamlFarkiUret(id: string, proje: ProjeTanimi): string {
  const govde = stringify({ [id]: proje }).trimEnd().split('\n').map((s) => `+   ${s}`).join('\n');
  return `+ projeler:\n${govde}`.slice(0, 4000);
}

/** Kurum `kisisel` ise proje özel (`hassas: true`): terminal `ozel` hassasiyetle açılır (çipteki "Özel" ile aynı). */
function projeTanimi(kurum: string, ad: string, yol: string): ProjeTanimi {
  return { kurum, ad, yol, durum: 'aktif', ...(kurum === 'kisisel' ? { hassas: true } : {}) };
}

/** Karar sonrası terminal açılamadı: kısa neden ve (IpcHatasi ise) kod. */
function terminalHatasi(e: unknown): { terminalHatasi: string; terminalHataKodu?: string } {
  const ipc = e instanceof IpcHatasi ? e : null;
  return {
    terminalHatasi: (ipc?.message ?? 'Terminal açılamadı').slice(0, 300),
    ...(ipc === null ? {} : { terminalHataKodu: ipc.kod.slice(0, 60) }),
  };
}

function projeKimligiVarMi(veri: OfisYaml, id: string): boolean {
  const kucuk = id.toLowerCase();
  return Object.keys(veri.projeler ?? {}).some((k) => k.toLowerCase() === kucuk);
}

export class YeniProjeServisi {
  readonly #s: YeniProjeSecenekleri;
  readonly #saat: () => number;
  readonly #bekleyenler = new Map<string, BekleyenYeniProje>();
  readonly #suren = new Set<string>();

  constructor(s: YeniProjeSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
    // Çökme/SIGKILL'den kalan bekleyenlerin soru/ekleri bellekte yok: hiçbir yol kapatamaz, açılışta düşer.
    try {
      s.db.run(
        `UPDATE approval SET status = 'expired', resolved_at = ?
         WHERE kind = 'plan' AND action_type = 'proje_ekle' AND status = 'bekliyor'`,
        this.#saat(),
      );
    } catch { /* açılışı engellemez */ }
  }

  #kayitDenetle(): void {
    let acik: boolean;
    try { acik = this.#s.kayitModuAcik() !== false; } catch { acik = true; }
    if (acik) throw new IpcHatasi(K.kayitModu, 'Kayıt modunda yeni proje önerilemez');
  }

  #incele(id: string, veri: OfisYaml): YeniProjeKlasorIncelemesi {
    return yeniProjeKlasoruIncele(id, veri, {
      ...(this.#s.ev === undefined ? {} : { ev: this.#s.ev }),
      ...(this.#s.veriDizini === undefined ? {} : { veriDizini: this.#s.veriDizini }),
      ofisYamlYolu: this.#s.bag.dosyaYolu,
      db: this.#s.db,
    });
  }

  #onayDurumuYaz(onayId: string, durum: 'izin' | 'ret' | 'expired', beklenen: readonly string[]): number {
    const yer = beklenen.map(() => '?').join(', ');
    return this.#s.db.run(
      `UPDATE approval SET status = ?, resolved_at = ? WHERE id = ? AND kind = 'plan' AND action_type = 'proje_ekle' AND status IN (${yer})`,
      durum, this.#saat(), onayId, ...beklenen,
    ).changes;
  }

  /** Bekleyen öneriyi kapatır (`expired`) ve verilen hatayı döndürür. */
  #dusur(onayId: string, hata: IpcHatasi): IpcHatasi {
    this.#onayDurumuYaz(onayId, 'expired', ['bekliyor']);
    this.#bekleyenler.delete(onayId);
    return hata;
  }

  #hepsiniDusur(): void {
    for (const onayId of this.#bekleyenler.keys()) {
      try { this.#onayDurumuYaz(onayId, 'expired', ['bekliyor']); } catch { /* yoksay */ }
    }
    this.#bekleyenler.clear();
  }

  oner(p: ProjeYeniOnerParams): ProjeYeniOnerSonucu {
    this.#kayitDenetle();
    const veri = this.#s.bag.etkinYapilandirma();
    const beklenenOzet = this.#s.bag.onayliOzetAl();
    if (veri === null || beklenenOzet === null) throw new IpcHatasi('config_yok', 'Onaylı yapılandırma bulunamadı');
    if (projeKimligiVarMi(veri, p.id)) throw new IpcHatasi('proje_var', 'Bu proje kimliği zaten kayıtlı');
    const kurum = p.kurum ?? varsayilanProjeKurumu(veri);
    if (kurum === undefined || !kayitliAktifKurumMu(veri, kurum)) {
      throw new IpcHatasi('kurum_yok', 'Kayıtlı kurum bulunamadı');
    }
    if (p.hesapId !== undefined && !veri.hesaplar?.some((h) => h.id === p.hesapId && h.saglayici === 'claude')) {
      throw new IpcHatasi(K.hesapGecersiz, 'Hesap kayıtlı değil ya da Claude hesabı değil');
    }
    const inceleme = this.#incele(p.id, veri);
    const ofisYamlFarki = ofisYamlFarkiUret(p.id, projeTanimi(kurum, p.ad, inceleme.klasorYolu));
    const hash = createHash('sha256')
      .update(JSON.stringify({ id: p.id, ad: p.ad, kurum, klasorYolu: inceleme.klasorYolu, beklenenOzet }))
      .digest('base64url');
    const onayId = this.#s.idUret?.() ?? randomUUID();
    // Tek kullanıcı, tek kart: yeni öneri öncekini kapatır (yetim satır ve bellekte soru kalmaz).
    this.#hepsiniDusur();
    // Soru ve ekler SQLite'a yazılmaz; yalnız yapılandırma önizleme meta verisi saklanır.
    const klasor = { klasorYolu: inceleme.klasorYolu, klasorVar: inceleme.klasorVar, klasorBosDegil: inceleme.klasorBosDegil };
    const meta = { id: p.id, ad: p.ad, kurum, ...klasor, hash, beklenenOzet };
    this.#s.db.run(
      `INSERT INTO approval (id, kind, action_type, summary, input_json, status, requested_at)
       VALUES (?, 'plan', 'proje_ekle', ?, ?, 'bekliyor', ?)`,
      onayId, `Yeni proje: ${p.id} (${kurum})`.slice(0, 300), JSON.stringify(meta), this.#saat(),
    );
    this.#bekleyenler.set(onayId, {
      id: p.id, ad: p.ad, kurum, ...klasor, hash, beklenenOzet, soru: p.soru,
      ...(p.hesapId === undefined ? {} : { hesapId: p.hesapId }),
      ...(p.ekler === undefined ? {} : { ekler: p.ekler }),
    });
    return { onayId, hash, id: p.id, ad: p.ad, kurum, ...klasor, ofisYamlFarki };
  }

  async karar(p: ProjeYeniKararParams): Promise<ProjeYeniKararSonucu> {
    // Kayıt modunda yalnız terminalsiz ret serbest (kart kapatılabilsin); onay ve kişisel konu açılışı reddedilir.
    if (p.karar === 'onayla' || p.kisiselKonuAc === true) this.#kayitDenetle();
    if (this.#suren.has(p.onayId)) throw new IpcHatasi('onay_kapali', 'Bu proje onayı zaten işleniyor');
    const bekleyen = this.#bekleyenler.get(p.onayId);
    const satir = this.#s.db.get<{ status: string }>(
      "SELECT status FROM approval WHERE id = ? AND kind = 'plan' AND action_type = 'proje_ekle'", p.onayId,
    );
    if (bekleyen === undefined || satir?.status !== 'bekliyor') {
      throw new IpcHatasi('onay_kapali', 'Bekleyen proje onayı bulunamadı');
    }
    const isGirdisi = {
      soru: bekleyen.soru, ...(p.kaynakOnayi === true ? { kaynakOnayi: true as const } : {}),
      ...(bekleyen.hesapId === undefined ? {} : { hesapId: bekleyen.hesapId }),
      ...(bekleyen.ekler === undefined ? {} : { ekler: [...bekleyen.ekler] }),
    };

    if (p.karar === 'reddet') {
      if (this.#onayDurumuYaz(p.onayId, 'ret', ['bekliyor']) !== 1) {
        throw new IpcHatasi('onay_kapali', 'Bekleyen proje onayı bulunamadı');
      }
      this.#bekleyenler.delete(p.onayId);
      if (p.kisiselKonuAc !== true) return { durum: 'reddedildi', onayId: p.onayId };
      // Ret kalıcı; terminal açılmazsa (ör. bellek_kritik) hata fırlatılmaz, kodla döner. Tekrar `terminal.isVer`
      // + `kaynakOnayi` ile yapılır (soru/ekler renderer'da; reddedilen açılış eki tüketmez).
      try {
        return { durum: 'reddedildi', onayId: p.onayId, terminal: await this.#s.isVer({ ...isGirdisi, kisiselKonu: konuSlug(bekleyen.id) }) };
      } catch (e) {
        return { durum: 'reddedildi', onayId: p.onayId, ...terminalHatasi(e) };
      }
    }

    if (p.hash !== bekleyen.hash) throw new IpcHatasi('onizleme_bayat', 'Onay özeti uyuşmuyor; yeniden önerin');
    const veri = this.#s.bag.etkinYapilandirma();
    const guncelOzet = this.#s.bag.onayliOzetAl();
    if (veri === null || guncelOzet === null || guncelOzet !== bekleyen.beklenenOzet) {
      throw this.#dusur(p.onayId, new IpcHatasi('onizleme_bayat', 'Yapılandırma değişti; öneriyi yeniden açın'));
    }
    if (projeKimligiVarMi(veri, bekleyen.id)) throw this.#dusur(p.onayId, new IpcHatasi('proje_var', 'Bu proje kimliği zaten kayıtlı'));
    if (!kayitliAktifKurumMu(veri, bekleyen.kurum)) throw this.#dusur(p.onayId, new IpcHatasi('kurum_yok', 'Kayıtlı kurum bulunamadı'));

    this.#suren.add(p.onayId);
    try {
      let inceleme: YeniProjeKlasorIncelemesi;
      try {
        inceleme = this.#incele(bekleyen.id, veri);
      } catch (e) {
        throw this.#dusur(p.onayId, e instanceof IpcHatasi ? e : new IpcHatasi(K.hedefGecersiz, 'Proje klasörü okunamadı'));
      }
      // Kartta gösterilen önizleme (yol, var/dolu) şimdiki durumdan farklıysa onaylanmamış şey yazılmaz.
      if (inceleme.klasorYolu !== bekleyen.klasorYolu || inceleme.klasorVar !== bekleyen.klasorVar
        || inceleme.klasorBosDegil !== bekleyen.klasorBosDegil) {
        throw this.#dusur(p.onayId, new IpcHatasi('onizleme_bayat', 'Klasör önizlemeden beri değişti; öneriyi yeniden açın'));
      }
      if (this.#onayDurumuYaz(p.onayId, 'izin', ['bekliyor']) !== 1) {
        throw new IpcHatasi('onay_kapali', 'Bekleyen proje onayı bulunamadı');
      }
      this.#bekleyenler.delete(p.onayId);

      const ilkEksik = inceleme.klasorVar ? null : ilkEksikDizin(inceleme.hedef);
      let gercekYol: string;
      try {
        if (!inceleme.klasorVar) await yeniProjeKlasoruAc(inceleme.hedef);
        const bilgi = lstatSync(inceleme.hedef);
        if (bilgi.isSymbolicLink() || !bilgi.isDirectory()) {
          throw new IpcHatasi(K.hedefGecersiz, 'Proje klasörü sembolik bağ ya da dosya olamaz');
        }
        if (!inceleme.klasorVar) await chmod(inceleme.hedef, 0o700);
        gercekYol = realpathSync(inceleme.hedef);
        if (!icindeMi(kanonikYol(inceleme.kanonikKok), gercekYol)) {
          throw new IpcHatasi(K.hedefGecersiz, 'Proje klasörü proje kökünün dışına çıkıyor');
        }
        if (gercekYol !== bekleyen.klasorYolu) {
          throw new IpcHatasi('onizleme_bayat', 'Klasör önizlemeden beri değişti; öneriyi yeniden açın');
        }
      } catch (e) {
        if (ilkEksik !== null) await bosKlasorleriGeriAl(inceleme.hedef, ilkEksik);
        this.#onayDurumuYaz(p.onayId, 'expired', ['izin']);
        if (e instanceof IpcHatasi) throw e;
        throw new IpcHatasi(K.hedefGecersiz, 'Proje klasörü oluşturulamadı');
      }

      const proje = projeTanimi(bekleyen.kurum, bekleyen.ad, gercekYol);
      try {
        await this.#s.bag.yazici.projeEkle(this.#s.bag.dosyaYolu, bekleyen.id, proje, { beklenenOzet: bekleyen.beklenenOzet });
      } catch (e) {
        if (ilkEksik !== null) await bosKlasorleriGeriAl(inceleme.hedef, ilkEksik);
        this.#onayDurumuYaz(p.onayId, 'expired', ['izin']);
        if (e instanceof ConfigYazimHatasi) {
          throw new IpcHatasi('proje_yaml_yazilamadi', 'Yapılandırma geçersiz veya diskte onaylanmamış dış düzenleme var');
        }
        throw e;
      }

      // Klasör ve ofis.yaml kaydı kalıcı: bundan sonraki hata "proje oluşturuldu, terminal açılamadı" olarak döner.
      const tamam = { durum: 'onaylandi' as const, onayId: p.onayId, projeId: bekleyen.id, klasorYolu: gercekYol };
      try {
        if (this.#s.yukleyici != null && (await this.#s.yukleyici.yukle('ic')).durum !== 'hazir') {
          throw new IpcHatasi('proje_yaml_yuklenemedi', 'Yazılan yapılandırma doğrulanamadı');
        }
        this.#s.configDegisti?.();
        return { ...tamam, terminal: await this.#s.isVer({ ...isGirdisi, projeId: bekleyen.id }) };
      } catch (e) {
        return { ...tamam, ...terminalHatasi(e) };
      }
    } finally {
      this.#suren.delete(p.onayId);
    }
  }

  kapat(): void {
    this.#hepsiniDusur();
  }
}

export function projeYeniRpcKaydet(
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>,
  servis: Pick<YeniProjeServisi, 'oner' | 'karar'>,
): void {
  sunucu.metotKaydet('proje.yeniOner', (ham) => {
    const p = ProjeYeniOnerParamsSemasi.safeParse(ham ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Yeni proje parametreleri geçersiz');
    return servis.oner(p.data);
  }, { roller: ['ui'] });
  sunucu.metotKaydet('proje.yeniKarar', (ham) => {
    const p = ProjeYeniKararParamsSemasi.safeParse(ham ?? {});
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Proje onay parametreleri geçersiz');
    return servis.karar(p.data);
  }, { roller: ['ui'] });
}
