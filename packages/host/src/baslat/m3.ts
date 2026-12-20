// M3 kompozisyonu (plan §7, §11, §23): kalkan + git kapısı + artefakt toplayıcı + yetenek kapısı.
// Koşu kancaları orkestraya, koşu kanca ortamı ve kalkan sağlayıcı adaptörlerine bağlanır.
// Boş ofiste sıfır iş: hiçbir şey koşu gelmeden git/süreç/ağ çalıştırmaz.
import { dirname } from 'node:path';
import type { KosuSonucu, KosuTanimi, OfisYaml, SaglayiciId, YetenekSaglayici } from '@ofis/contracts';
import type { ClaudeKalkan } from '../adapters/claude/onay.js';
import { sabitCalisanAyari } from '../adapters/claude/profil.js';
import { claudeTarayiciAyari, tarayiciKesisimi } from '../adapters/claude/tarayici.js';
import type { OrtamSecenekleri } from '../surec/ortam.js';
import { ArtifactToplayici } from '../artifacts/toplayici.js';
import type { Db } from '../db.js';
import { anlikGoruntuAl } from '../git/anlikGoruntu.js';
import { kosuSonrasiTara } from '../git/atif.js';
import { DepoBekcisi } from '../git/bekci.js';
import { kosuKancasiKur, VARSAYILAN_BEKLEME_MS, type KosuKancasi } from '../git/kanca.js';
import type { KancaOnayKapisi } from '../git/kancaOnay.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { kalkanKancalariKur } from '../kalkan/kancalar.js';
import { kalkanMetotlariKaydet } from '../kalkan/rpc.js';
import { kalkanServisiKur, type KalkanServisi } from '../kalkan/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import { GorevDeposu } from '../orkestrasyon/depo.js';
import type { KosuKancalari, KosuSonrasiBilgi } from '../orkestrasyon/kosu.js';
import { gorevAkisMetoduKaydet } from '../orkestrasyon/gorevAkis.js';
import { tarayiciGoruntuDeposuKur, tarayiciGoruntuMetoduKaydet } from '../orkestrasyon/tarayiciGoruntu.js';
import { uzaktanOturumDeposuKur, uzaktanOturumMetoduKaydet } from '../orkestrasyon/uzaktanOturum.js';
import { projeKoku } from '../yasam/git.js';
import { kosuArtefaktAdaylari } from './artefaktAday.js';
import { YetenekDeposu } from '../yetenek/depo.js';
import type { OzellikYoklayici } from '../yetenek/probe.js';
import { YetenekServisi } from '../yetenek/servis.js';
import { surumKaynagiKur } from '../yetenek/surumKaynagi.js';
import type { SabitProfil } from '../orkestrasyon/profil.js';
import { yetenekKapisiKur, type YetenekKosulu } from '../orkestrasyon/yetenekKapisi.js';
import type { OfisYollari } from '../yollar.js';

/** Adaptör kaydına verilen koşu dikişleri (kanca ortamı + kalkan). */
export interface AdaptorKancalari {
  kosuOrtami(t: KosuTanimi): Pick<OrtamSecenekleri, 'kanca'>;
  claudeKalkan: ClaudeKalkan;
  tarayiciSonucu: ReturnType<typeof kalkanKancalariKur>['tarayiciSonucu'];
  tarayiciGoruntu(t: KosuTanimi, g: { mime: string; b64: string }): void;
  uzaktanAcik(t: KosuTanimi): boolean;
  uzaktanOturum(t: KosuTanimi, url: string | null): void;
  agyAskKurallari(t: KosuTanimi): readonly string[];
  agyKomutReddi(t: KosuTanimi, komut: string): void;
}

export interface M3Kurulumu {
  db: Db;
  yazici: OlayYazici;
  sunucu: Pick<IpcSunucusu, 'kancaTokenUret' | 'kancaTokenIptal' | 'metotKaydet' | 'kayitModu'>;
  yollar: Pick<OfisYollari, 'veri' | 'hostSock' | 'gitKanca' | 'ofisYaml'>;
  etkin: () => OfisYaml | null;
  kayitModuAcik: () => boolean;
  log: (satir: string) => void;
  /** Deploy kartı "Panelde aç": onaylı Coolify panel adresi (baslat/m5.ts). */
  panelUrl?: (hedef: string, projeId: string | null) => string | undefined;
  saat?: () => number;
}

export interface M3Katmani {
  kalkan: KalkanServisi;
  gitKapisi: KancaOnayKapisi;
  bekci: DepoBekcisi;
  artefakt: ArtifactToplayici;
  /** Orkestraya verilen koşu kancaları (ekTalimat, once, sonra). */
  kancalar: KosuKancalari;
  adaptorKancalari: AdaptorKancalari;
  /** Kuyruk uyandırıcısı (git onayı çözülünce); orkestra kurulunca bağlanır. */
  kuyrukBagla(pompala: () => void): void;
  kapat(): Promise<void>;
}

interface KosuIzi {
  kanca: KosuKancasi | null;
  bekci: boolean;
  /** Anlık görüntü yoksa (git'siz, meşgul, hata) atıf taraması yapılmaz. */
  preHead: string | null | undefined;
  baslangic: number;
}

type Uretici = 'claude' | 'codex' | 'agy' | 'demo';
const URETICILER: ReadonlySet<string> = new Set(['claude', 'codex', 'agy', 'demo']);

export function m3Kur(k: M3Kurulumu): M3Katmani {
  const saat = k.saat ?? Date.now;
  const bekci = new DepoBekcisi();
  let pompala: () => void = () => undefined;
  const kalkan = kalkanServisiKur({
    db: k.db, yazici: k.yazici, bekci, kayitModuAcik: k.kayitModuAcik, kuyruguUyandir: () => pompala(),
    ...(k.panelUrl === undefined ? {} : { panelUrl: k.panelUrl }),
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  kalkanMetotlariKaydet(k.sunucu, kalkan);
  const gorevler = new GorevDeposu(k.db);
  // Her kararda: sabit profil ∩ güncel YAML; hassas görevde ve kayıt modunda kart özetine adres girmez.
  const kk = kalkanKancalariKur(kalkan, () => k.etkin()?.kalkan ?? {}, dirname(k.yollar.ofisYaml), t => {
    try {
      const a = tarayiciKesisimi(sabitCalisanAyari(t) ?? {}, claudeTarayiciAyari(k.etkin(), t.calisanId));
      if (a === undefined) return undefined;
      return { kip: a.tarayici, cihaz: a.chromeCihazi, hassas: k.kayitModuAcik() || gorevler.kosuHassasiyeti(t.runId) !== 'is' };
    } catch {
      return undefined;
    }
  });
  const goruntuDeposu = tarayiciGoruntuDeposuKur({
    db: k.db, kosularDizini: `${k.yollar.veri}/kosular`, kayitModuAcik: k.kayitModuAcik, saat,
  });
  tarayiciGoruntuMetoduKaydet(k.sunucu, goruntuDeposu);
  // Remote Control (spike 12): yalnız iş hassasiyetinde ve kayıt modu kapalıyken; adres bellekte, koşu bitince silinir.
  const uzaktanDeposu = uzaktanOturumDeposuKur({ db: k.db, kayitModuAcik: k.kayitModuAcik });
  uzaktanOturumMetoduKaydet(k.sunucu, uzaktanDeposu);
  // Görev akışı: tek görevin koşu olayları DB'den sayfalı (renderer tamponu düşürdüğünde).
  gorevAkisMetoduKaydet(k.sunucu, k.db);
  const uzaktanAcik = (t: KosuTanimi): boolean => {
    try {
      return !k.kayitModuAcik() && gorevler.kosuHassasiyeti(t.runId) === 'is';
    } catch {
      return false;
    }
  };
  const artefakt = new ArtifactToplayici({
    db: k.db, ciktilarDizini: `${k.yollar.veri}/ciktilar`, yayinci: k.yazici,
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  const izler = new Map<string, KosuIzi>();

  const once = async (t: KosuTanimi) => {
    const iz: KosuIzi = { kanca: null, bekci: false, preHead: undefined, baslangic: saat() };
    izler.set(t.runId, iz);
    await kk.once?.(t);
    if (t.erisim === 'aracsiz') return undefined;
    let sonuc: { preHead: string | null; preStash: string | null } | undefined;
    if (t.erisim === 'tam') {
      try {
        const g = await anlikGoruntuAl(t.cwd, bekci);
        if (g.gitVar) {
          sonuc = { preHead: g.preHead, preStash: g.preStash };
          iz.preHead = g.preHead;
        }
      } catch {
        k.log('anlık görüntü alınamadı; koşu geri alma noktası olmadan sürer');
      }
    }
    bekci.kosuBasladi(t.cwd, t.runId);
    iz.bekci = true;
    if (t.kalkan) {
      // Kanca kurulamazsa koşu başlamaz (Codex tam erişimde kancasız açılmaz).
      iz.kanca = await kosuKancasiKur({
        sunucu: k.sunucu, soketYolu: k.yollar.hostSock, kokDizin: k.yollar.gitKanca, runId: t.runId,
        tokenSureMs: t.tavan.zamanAsimiDk * 60_000 + VARSAYILAN_BEKLEME_MS,
      });
    }
    return sonuc;
  };

  const sonra = async (t: KosuTanimi, s: KosuSonucu, ek: KosuSonrasiBilgi = {}) => {
    const iz = izler.get(t.runId);
    izler.delete(t.runId);
    // Önce git temizliği: token iptal, depo serbest; ardından host git'i (atıf, push ön denetimi).
    iz?.kanca?.temizle();
    if (iz?.bekci === true) bekci.kosuBitti(t.cwd, t.runId);
    if (iz !== undefined && iz.preHead !== undefined) await atifDenetle(t, iz.preHead);
    await kk.sonra?.(t, s);
    if (iz !== undefined && s.durum === 'tamam' && t.erisim !== 'aracsiz') await artefaktTopla(t, iz.baslangic, ek);
  };

  async function atifDenetle(t: KosuTanimi, preHead: string | null): Promise<void> {
    try {
      const { atifli } = await kosuSonrasiTara(t.cwd, preHead);
      if (atifli.length === 0) return;
      k.log(`atıf taraması: ${atifli.length} commit AI atfı taşıyor`);
      // Kalkan kapalı ya da koşu iptal edilmiş olsa da iz kalır (D6 m3.ts:128): koşu satırı + olay.
      try {
        k.yazici.onayYaz({ type: 'run.attribution_hit', ts: saat(), runId: t.runId, commitSayisi: atifli.length }, (db) => {
          db.run('UPDATE run SET attribution_hit = 1 WHERE id = ?', t.runId);
        });
      } catch {
        k.log('atıf kaydı yazılamadı');
      }
      kalkan.ret(t, {
        tur: 'git.push', izinVerilemez: true,
        ozet: `${atifli.length} commit AI atfı taşıyor; push kapısı bu commit'leri reddeder`,
      });
    } catch {
      k.log('atıf taraması yapılamadı');
    }
  }

  async function artefaktTopla(t: KosuTanimi, baslangic: number, ek: KosuSonrasiBilgi): Promise<void> {
    const satir = k.db.get<{ provider: string; task_id: string; project_id: string | null }>(`
      SELECT r.provider, s.task_id, s.project_id FROM run r JOIN step s ON s.id = r.step_id WHERE r.id = ?
    `, t.runId);
    if (satir === undefined || !URETICILER.has(satir.provider)) return;
    try {
      // Adaylar koşuya bağlı kanıttan (dosya olayı, oturum dizini); yoksa süzülmüş proje taraması.
      const pencere = { baslangicMs: baslangic, bitisMs: saat() };
      const { adaylar, kokler } = await kosuArtefaktAdaylari(satir.provider, t, pencere, ek);
      const sonuc = await artefakt.topla({
        runId: t.runId, taskId: satir.task_id, projectId: satir.project_id, provider: satir.provider as Uretici,
        requestedModel: t.model, izinliKokler: kokler, adaylar, tara: false, pencere,
      });
      if (sonuc.toplanan.length > 0) k.log(`artefakt: ${sonuc.toplanan.length} dosya toplandı`);
    } catch {
      k.log('artefakt toplanamadı');
    }
  }

  const ortam = (t: KosuTanimi): Pick<OrtamSecenekleri, 'kanca'> => {
    const kanca = izler.get(t.runId)?.kanca;
    return kanca ? { kanca: kanca.kanca } : {};
  };

  return {
    kalkan, gitKapisi: kalkan.gitKapisi, bekci, artefakt,
    kancalar: { ...(kk.ekTalimat === undefined ? {} : { ekTalimat: kk.ekTalimat }), once, sonra },
    adaptorKancalari: {
      kosuOrtami: ortam, claudeKalkan: kk.claudeKalkan,
      tarayiciSonucu: kk.tarayiciSonucu, tarayiciGoruntu: (t, g) => goruntuDeposu.yaz(t.runId, g),
      uzaktanAcik, uzaktanOturum: (t, url) => uzaktanDeposu.yaz(t.runId, url),
      agyAskKurallari: (t) => kk.agyAskKurallari(t), agyKomutReddi: (t, komut) => kk.agyKomutReddi(t, komut),
    },
    kuyrukBagla: (p) => { pompala = p; },
    kapat: async () => {
      for (const iz of izler.values()) iz.kanca?.temizle();
      izler.clear();
      await kalkan.kapat();
    },
  };
}

export interface YetenekKurulumu {
  db: Db;
  yazici: OlayYazici;
  etkin: () => OfisYaml | null;
  ofisYamlYolu: string;
  kayitliSaglayicilar: () => readonly SaglayiciId[];
  /** Prompt'suz yerleşik özellik yoklaması (baslat/ozellikYoklama.ts); yalnız `yetenek.yokla` ile. */
  ozellikYoklayici?: OzellikYoklayici;
  /** runtime.json (masaüstünün `--version` sürümleri); verilmezse yalnız son yoklama sürümü. */
  runtimeYolu?: string;
  /** Claude coolify_deploy kapısı: panel anahtarı var mı (sırsız, mcpSunucu.ts `coolifyAnahtarVarKur`). */
  coolifyAnahtari?: (panelId: string) => Promise<boolean>;
  saat?: () => number;
}

/** Yetenek haritası (plan §23): yoklama yalnız `yetenek.yokla` ile; açılışta probe yok. */
export function yetenekKur(k: YetenekKurulumu): {
  servis: YetenekServisi; onKosul: (id: string, p: SabitProfil) => Promise<YetenekKosulu>;
} {
  const servis = new YetenekServisi({
    db: k.db, yayinci: k.yazici, olaylar: k.yazici, etkin: k.etkin,
    projeDizinleri: () => Object.values(k.etkin()?.projeler ?? {}).flatMap((p) => p.yol ? [projeKoku(p.yol, k.ofisYamlYolu)] : []),
    kapaliSaglayicilar: () => {
      const kayitli = new Set<string>(k.kayitliSaglayicilar());
      return new Set((['claude', 'codex', 'agy'] as const).filter((s): s is YetenekSaglayici => !kayitli.has(s)));
    },
    // CLI sürümü değişince yoklama ve koşu gözlemi kanıtı bayatlar (durum.ts).
    surumler: surumKaynagiKur(new YetenekDeposu(k.db), k.runtimeYolu),
    ...(k.ozellikYoklayici === undefined ? {} : { ozellikYoklayici: k.ozellikYoklayici }),
    ...(k.saat === undefined ? {} : { saat: k.saat }),
  });
  return { servis, onKosul: yetenekKapisiKur(servis, k.db, k.saat, k.coolifyAnahtari) };
}
