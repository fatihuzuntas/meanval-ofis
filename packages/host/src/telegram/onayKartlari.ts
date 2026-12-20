// Telefona düşen onay kartlarının metinleri (K3). Kart, masaüstündeki onayı ayırt etmeye yetecek
// bilgiyi taşır; metin Telegram sınırına sığmıyor ya da redaksiyon içeriği değiştiriyorsa kart
// yalnız Reddet düğmesiyle gider (görülmeyen içerik telefondan onaylanmaz).
import { redact, type CoolifyYazmaKarti, type UzaktanIstek } from '@ofis/contracts';
import type { Db } from '../db.js';
import { gorevListesi } from '../orkestrasyon/uzlastirma.js';
import type { OnayKartTuru } from './onayJetonu.js';
import { kisaKimlik, temizMetin } from './yetkili.js';

export interface Kart {
  tur: OnayKartTuru;
  hedefId: string;
  metin: string;
  yalnizRet: boolean;
}

/** Telefona giden kart metni sınırı (temizMetin ile aynı). */
const KART_SINIRI = 3500;
const ALINTI = 500;
const SIGMIYOR = 'Ayrıntılar telefona sığmıyor; onay masaüstünde, buradan yalnız reddedilebilir.';

/** Metin olduğu gibi gösterilemiyorsa (uzun ya da redakte) yalnız ret. */
function tamGosterilir(metin: string): boolean {
  return metin.length <= KART_SINIRI && redact(metin) === metin;
}

export function kalkanKarti(onayId: string, tur: string, ozet: string): Kart {
  return { tur: 'kalkan', hedefId: onayId, metin: `Kalkan onayı bekliyor (${tur})\n${ozet}`, yalnizRet: false };
}

export function planKarti(db: Db, gorevId: string): Kart | null {
  const g = db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId);
  if (g?.status !== 'plan_bekliyor') return null;
  const ozet = gorevListesi(db, false, null, gorevId).gorevler[0]?.planOzeti ?? null;
  const adimlar = db.all<{ employee_id: string }>('SELECT employee_id FROM step WHERE task_id = ? ORDER BY idx', gorevId);
  const satirlar = [`Plan onayı bekliyor: görev ${kisaKimlik(gorevId)}`, ...(ozet === null ? [] : [ozet]),
    `Adımlar: ${adimlar.map(a => a.employee_id).join(' → ')}`];
  return { tur: 'plan', hedefId: gorevId, metin: satirlar.join('\n'), yalnizRet: false };
}

/** Masaüstü kartıyla aynı içerik: komut, klasör ve çağrılan package.json betik gövdeleri. */
export function uzaktanKarti(u: UzaktanIstek): Kart {
  const satirlar = [`Uzaktan çalıştırma onayı: ${u.projeId} (${u.profilId})`];
  if (u.plan === null) satirlar.push('Onaylanabilir plan yok; yalnız reddedilebilir.');
  else {
    satirlar.push(`Klasör: ${u.plan.cwd}`, `Komut: ${u.plan.komut}`);
    for (const b of u.plan.betikler) satirlar.push(`Betik ${b.ad}:`, b.govde);
  }
  if (u.guvenlikNedeni !== null) satirlar.push(`Neden: ${u.guvenlikNedeni}`);
  const metin = satirlar.join('\n');
  if (!u.onaylanabilir) return { tur: 'uzaktan', hedefId: u.istekId, metin, yalnizRet: true };
  if (tamGosterilir(metin)) return { tur: 'uzaktan', hedefId: u.istekId, metin, yalnizRet: false };
  const ozet = `Uzaktan çalıştırma onayı: ${u.projeId} (${u.profilId})\n${SIGMIYOR}`;
  return { tur: 'uzaktan', hedefId: u.istekId, metin: ozet, yalnizRet: true };
}

/** Uygulama adı ve kimliği kartta: aynı paneldeki iki kart ayırt edilir. */
export function coolifyKarti(k: CoolifyYazmaKarti): Kart {
  const ad = k.uygulamaAd === null ? '' : `${k.uygulamaAd} `;
  const metin = `Coolify ${k.fiil} onayı: ${ad}(${k.uuid})\nPanel: ${k.panelId}`;
  return { tur: 'coolify', hedefId: k.kartId, metin, yalnizRet: !tamGosterilir(metin) };
}

const COOLIFY_SONUCU: Record<CoolifyYazmaKarti['durum'], string> = {
  acik: 'Kart açık', yurutuluyor: 'Yürütülüyor', yurutuldu: 'Yürütüldü', reddedildi: 'Reddedildi',
  hata: 'Hata', suresi_doldu: 'Kartın süresi doldu; yürütülmedi',
};

/** Coolify kararının gerçek sonucu (callback yanıtı, en çok 190 karakter). */
export function coolifySonucMetni(k: CoolifyYazmaKarti): string {
  const ek = k.mesaj === null || k.durum === 'reddedildi' ? '' : `: ${k.mesaj}`;
  return temizMetin(`${COOLIFY_SONUCU[k.durum]}${ek}`, 190);
}

/** Son koşu raporundan kısa alıntı (`done` olayı); yoksa null. */
export function raporAlintisi(db: Db, gorevId: string): string | null {
  const r = db.get<{ payload: string }>(`SELECT e.payload FROM event e JOIN run r ON r.id = e.run_id
    JOIN step s ON s.id = r.step_id WHERE s.task_id = ? AND e.type = 'done' ORDER BY e.id DESC LIMIT 1`, gorevId);
  if (r === undefined) return null;
  try {
    const rapor = (JSON.parse(r.payload) as { rapor?: unknown }).rapor;
    return typeof rapor === 'string' && rapor.trim() !== '' ? temizMetin(rapor.trim(), ALINTI) : null;
  } catch {
    return null;
  }
}
