// Yarım taslaklar (öneri 3): onaya gelmemiş, içerik girilmiş oturumlar son düzenleme zamanına göre.
// Liste salt okunurdur; açmak CRM'e yazmaz, revizyonu ve düzenleme zamanını değiştirmez.
import { IntakeTaslagiSemasi, type IntakeTaslagi, type IntakeYarimTaslak } from '@ofis/contracts';
import type { Db } from '../db.js';
import { bosTaslak } from './taslak.js';

/** Terk edilmiş eski taslaklar listeyi doldurmaz. */
const TASLAK_OMRU_MS = 30 * 86_400_000;
const TASLAK_SINIRI = 20;

interface Satir {
  id: string;
  status: IntakeYarimTaslak['asama'];
  draft_json: string;
  missing_json: string;
  updated_at: number;
}

function etiketBul(t: IntakeTaslagi): string | undefined {
  for (const ad of ['baslik', 'firma', 'musteriAd'] as const) {
    const d = t[ad].durum === 'dolu' ? t[ad].deger : null;
    if (typeof d === 'string' && d.trim() !== '') return d.trim().slice(0, 120);
  }
  return undefined;
}

/**
 * Makbuz/kurulum bekleyenler ve onay kartları ayrı listededir (öncelikleri korunur). Etiket (iş başlığı, firma
 * ya da müşteri adı) yalnız `adli` iken eklenir; kayıt modunda liste ad taşımaz.
 */
export function yarimTaslaklar(db: Db, simdi: number, adli: boolean): IntakeYarimTaslak[] {
  return db.all<Satir>(`
    SELECT id, status, draft_json, missing_json, updated_at FROM intake_session
    WHERE status IN ('taslak', 'onizleme', 'hata') AND pending_receipt = 0
      AND setup_status <> 'proje_kurulumu_bekliyor' AND draft_json <> ? AND updated_at > ?
    ORDER BY updated_at DESC, id
    LIMIT ${TASLAK_SINIRI}
  `, JSON.stringify(bosTaslak()), simdi - TASLAK_OMRU_MS).map((s) => {
    const eksik: unknown = JSON.parse(s.missing_json);
    const sonuc: IntakeYarimTaslak = {
      oturumId: s.id, guncellendi: s.updated_at, asama: s.status,
      eksikSayisi: Array.isArray(eksik) ? eksik.length : 0,
    };
    if (!adli) return sonuc;
    const t = IntakeTaslagiSemasi.safeParse(JSON.parse(s.draft_json));
    const etiket = t.success ? etiketBul(t.data) : undefined;
    return etiket === undefined ? sonuc : { ...sonuc, etiket };
  });
}
