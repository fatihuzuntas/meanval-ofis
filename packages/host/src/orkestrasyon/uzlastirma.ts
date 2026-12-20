// Bağlantı uzlaştırması (D7/D8 uzlastirma.ts:128): `onay.liste`, `eylem.liste`, `gorev.liste` host'un kalıcı
// kaydından okunur; olay tamponu taşsa da bekleyen kart kaybolmaz. Kayıt modunda `ozel`/`finans` görevin
// satırı hiç dönmez (v4 §26.2). Kayıt modunda `is` görevin satırı da yalnız kimlik, eylem türü ve karar
// durumunu taşır (D9 uzlastirma.ts:49): onay özeti, eylem kartının hedef/komut/gerekçesi ve plan özeti
// host'tan çıkmaz (sözlükte olmayan müşteri adı ya da yerel yol taşıyabilir). Bekleyen görevin satırı
// zamanlayıcının son bekleme kararını taşır (öneri 6, bekleme.ts); okuma kota yoklaması başlatmaz.
import {
  EylemKartiYukuSemasi, GorevDurumuSemasi, GorevHassasiyetiSemasi, GorevListeParamsSemasi, UzlastirmaListeParamsSemasi,
  type EylemKartiYuku, type EylemListeSonucu, type GorevBeklemesi, type GorevListeSonucu, type OnayListeSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import { beklemeOku, type BeklemeKaynagi } from './bekleme.js';

/** Koşunun bekleme görünümü (motor bağlıysa); yoksa satırlar `bekleme: null` taşır. */
export type BeklemeOkuyucu = (runId: string, kayitModu: boolean) => GorevBeklemesi | null;

const SINIR = 500;
/** Bitmiş görevlerden listeye girenler (en yeni). */
const BITMIS_GOREV_SINIRI = 200;

/** Kayıt modunda kartta gösterilen sabit yer tutucu (şema boş metne izin vermez). */
export const KAYIT_MODU_GIZLI = 'Kayıt modunda gizli';

/** Kayıt modu eylem kartı: yalnız tür; hedef/komut/gerekçe ve push ayrıntısı düşer. */
export function kayitModuKarti(kart: EylemKartiYuku): EylemKartiYuku {
  const neden = KAYIT_MODU_GIZLI;
  const o = kart.oneri;
  const oneri: EylemKartiYuku['oneri'] = o.tur === 'git.push' ? { tur: o.tur, neden, hedef: KAYIT_MODU_GIZLI }
    : o.tur === 'komut' ? { tur: o.tur, neden, komut: KAYIT_MODU_GIZLI }
      : o.tur === 'deploy' ? { tur: o.tur, neden, hedef: KAYIT_MODU_GIZLI } : { tur: o.tur, neden };
  return { oneri, bilesik: false };
}

function parametre(p: unknown): void {
  if (!UzlastirmaListeParamsSemasi.safeParse(p ?? {}).success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
}

function hassasSart(kayitModu: boolean, alias: string): string {
  return kayitModu ? ` AND ${alias}.sensitivity = 'is'` : '';
}

export function onayListesi(db: Db, kayitModu: boolean): OnayListeSonucu {
  const satirlar = db.all<{ id: string; run_id: string; task_id: string | null; action_type: string | null; summary: string; requested_at: number }>(`
    SELECT a.id, a.run_id, a.task_id, a.action_type, a.summary, a.requested_at FROM approval a
    LEFT JOIN task t ON t.id = a.task_id
    WHERE a.kind = 'dis_eylem' AND a.status = 'bekliyor' AND a.run_id IS NOT NULL
      ${kayitModu ? "AND COALESCE(t.sensitivity, 'is') = 'is'" : ''}
    ORDER BY a.requested_at, a.id LIMIT ${SINIR}`);
  return {
    onaylar: satirlar.map((s) => ({
      onayId: s.id, runId: s.run_id, gorevId: s.task_id, tur: (s.action_type ?? 'bilinmiyor').slice(0, 40),
      ozet: kayitModu ? '' : s.summary.slice(0, 2000), ts: Math.max(0, Math.trunc(s.requested_at)),
    })),
  };
}

export function eylemListesi(db: Db, kayitModu: boolean): EylemListeSonucu {
  const satirlar = db.all<{ id: string; run_id: string; task_id: string; project_id: string | null; payload_json: string; ts: number | null }>(`
    SELECT p.id, p.run_id, p.task_id, p.project_id, p.payload_json, r.ended_at AS ts FROM proposal p
    JOIN task t ON t.id = p.task_id LEFT JOIN run r ON r.id = p.run_id
    WHERE p.status = 'acik'${hassasSart(kayitModu, 't')}
    ORDER BY COALESCE(r.ended_at, 0), p.id LIMIT ${SINIR}`);
  const eylemler: EylemListeSonucu['eylemler'] = [];
  for (const s of satirlar) {
    try {
      const kart = EylemKartiYukuSemasi.safeParse(JSON.parse(s.payload_json));
      if (!kart.success) continue;
      eylemler.push({
        eylemId: s.id, runId: s.run_id, gorevId: s.task_id, projeId: s.project_id,
        kart: kayitModu ? kayitModuKarti(kart.data) : kart.data, ts: s.ts ?? 0,
      });
    } catch {
      // Bozuk kart listeyi bozmaz.
    }
  }
  return { eylemler };
}

function planOzeti(json: string | null): string | null {
  if (json === null) return null;
  try {
    const plan: unknown = JSON.parse(json);
    if (typeof plan === 'object' && plan !== null && 'ozet' in plan && typeof plan.ozet === 'string') {
      return plan.ozet.slice(0, 500) || null;
    }
  } catch {
    // Plan okunamazsa özet yok.
  }
  return null;
}

/** Görev nedeni: bekleyen görevde bekleme türü, kesilen/iptal edilen görevde son koşunun durumu. */
function gorevNedeni(durum: string, sonDurum: string | null, bekleme: GorevBeklemesi | null): string | null {
  if (bekleme !== null && bekleme.tur !== null) return bekleme.tur;
  if (durum === 'iptal') return 'iptal';
  if (durum === 'hata') return sonDurum === 'interrupted' ? 'interrupted' : 'hata';
  if (durum === 'suruyor' && sonDurum === 'limit_bekliyor') return 'limitli';
  return null;
}

export function gorevListesi(
  db: Db, kayitModu: boolean, bekleme: BeklemeOkuyucu | null = null, gorevId?: string,
): GorevListeSonucu {
  const satirlar = db.all<{
    id: string; status: string; plan_json: string | null; created_at: number; calisan: string | null;
    proje: string | null; son_run: string | null; son_ts: number | null; atif: number | null;
    son_durum: string | null; bekleyen_run: string | null; sensitivity: string;
  }>(`
    SELECT t.id, t.status, t.plan_json, t.created_at, t.sensitivity,
      (SELECT s.employee_id FROM step s WHERE s.task_id = t.id ORDER BY s.idx LIMIT 1) AS calisan,
      (SELECT s.project_id FROM step s WHERE s.task_id = t.id ORDER BY s.idx LIMIT 1) AS proje,
      (SELECT r.id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id
        ORDER BY COALESCE(r.started_at, 0) DESC, r.attempt DESC LIMIT 1) AS son_run,
      (SELECT MAX(COALESCE(r.ended_at, r.started_at)) FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id) AS son_ts,
      (SELECT SUM(r.attribution_hit) FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id) AS atif,
      (SELECT r.status FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id
        ORDER BY s.idx DESC, r.attempt DESC LIMIT 1) AS son_durum,
      (SELECT r.id FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = t.id
        AND r.status IN ('kuyrukta','limit_bekliyor') ORDER BY s.idx DESC, r.attempt DESC LIMIT 1) AS bekleyen_run
    FROM task t
    WHERE (t.status IN ('planlaniyor','plan_bekliyor','suruyor') OR t.id IN (
      SELECT id FROM task WHERE status IN ('bitti','hata','iptal') ORDER BY created_at DESC LIMIT ${BITMIS_GOREV_SINIRI}))
      ${hassasSart(kayitModu, 't')}${gorevId === undefined ? '' : ' AND t.id = ?'}
    ORDER BY t.created_at, t.id LIMIT ${SINIR}`, ...(gorevId === undefined ? [] : [gorevId]));
  const gorevler: GorevListeSonucu['gorevler'] = [];
  for (const s of satirlar) {
    const durum = GorevDurumuSemasi.safeParse(s.status);
    if (!durum.success || s.calisan === null) continue;
    // Bilinmeyen değer hassas sayılır (fail-closed).
    const hassasiyet = GorevHassasiyetiSemasi.safeParse(s.sensitivity);
    const b = s.bekleyen_run === null || bekleme === null || durum.data !== 'suruyor' ? null : bekleme(s.bekleyen_run, kayitModu);
    gorevler.push({
      gorevId: s.id, calisanId: s.calisan, projeId: s.proje, durum: durum.data, neden: gorevNedeni(s.status, s.son_durum, b),
      ts: Math.max(0, Math.trunc(s.son_ts ?? s.created_at)), sonRunId: s.son_run,
      atifSayisi: Math.max(0, s.atif ?? 0), planOzeti: kayitModu ? null : planOzeti(s.plan_json), bekleme: b,
      sensitivity: hassasiyet.success ? hassasiyet.data : 'ozel',
    });
  }
  return { gorevler };
}

/** `kaynak`: orkestra motoru (bekleme defteri + kuyruk sırası); yoksa bekleme nedeni dönmez. */
export function uzlastirmaMetotlariKaydet(sunucu: IpcSunucusu, db: Db, kaynak: BeklemeKaynagi | null = null): void {
  const kayitModu = () => sunucu.kayitModu.acik;
  // Kayıt modunda hesap, olaylar ve `calisan.liste` ile aynı `hesap-N` takma adını alır (Fable 5).
  const takma = (id: string): string => sunucu.kayitModu.sozlukDisiAd('hesap', id);
  const bekleme: BeklemeOkuyucu | null = kaynak === null ? null : (runId, km) => beklemeOku(kaynak, runId, km ? takma : null);
  sunucu.metotKaydet('onay.liste', (p) => { parametre(p); return onayListesi(db, kayitModu()); });
  sunucu.metotKaydet('eylem.liste', (p) => { parametre(p); return eylemListesi(db, kayitModu()); });
  sunucu.metotKaydet('gorev.liste', (p) => {
    const g = GorevListeParamsSemasi.safeParse(p ?? {});
    if (!g.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    return gorevListesi(db, kayitModu(), bekleme, g.data.gorevId);
  });
}
