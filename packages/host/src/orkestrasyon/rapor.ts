// Görev raporu (plan §6.2, §10.1): `ciktilar/<gorevId>/rapor.md` dosyasını host yazar.
// Her koşu bir bölüm ekler (devam/yeniden deneme geçmişi kaybolmaz). Tüm metin redact()'ten geçer:
// rapor dosyasında token deseni bulunmaz (M3 kabul 6). Dizin 0700, dosya 0600.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { redact, type KosuNedeni } from '@ofis/contracts';
import { ozelDizinHazirla } from '../yollar.js';

export const RAPOR_DOSYASI = 'rapor.md';
const KIMLIK = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface RaporBolumu {
  gorevId: string;
  runId: string;
  deneme: number;
  calisanId: string;
  projeId: string | null;
  saglayici: string;
  hesapId: string;
  model: string;
  neden: KosuNedeni;
  baslangic: number;
  bitis: number;
  tokIn: number | null;
  tokOut: number | null;
  tokCache: number | null;
  maliyet: number | null;
  reddedilenler: readonly string[];
  hata: string | null;
  metin: string;
  degisiklik?: string;
  yerelKayit?: boolean;
  /** Koşu bitti ama onay bekleyen eylem var (ör. "1 eylem onay bekliyor"). */
  uyari?: string;
  /** Koşuyu başlatan, bitmiş göreve kullanıcının yanıtı. */
  yanit?: string;
  /** Koşu sürerken kullanıcının gönderdiği ara mesajlar ve yumuşak yönlendirmeler. */
  araMesajlar?: readonly string[];
}

// Sağlayıcının kendi commit denemesine ait başarısızlık cümlesi (host commit sonucuyla çelişebilir).
const COMMIT_BASARISIZ = /(commit[^.\n]{0,60}(atılamadı|yapılamadı|başarısız|başaramadım|engellendi|reddedildi)|(could ?n[o']t|unable to|failed to|cannot|can't) (create (a |the )?)?commit|commit (failed|was blocked|was rejected))/i;

const NEDEN_METNI: Record<KosuNedeni, string> = {
  tamam: 'tamamlandı', hata: 'hata', iptal: 'iptal edildi', zamanAsimi: 'zaman aşımında durduruldu',
  tavanAsildi: 'görev tavanı aşıldığı için durduruldu', limitli: 'hesap limitinde (devam bekliyor)',
  interrupted: 'kesildi', denemeBitti: 'yeniden deneme hakkı bitti',
};

function sayi(n: number | null): string {
  return n === null ? 'bilinmiyor' : String(n);
}

/** Saf: bölüm metni (redaksiyon yazımda). */
export function raporBolumu(b: RaporBolumu): string {
  const sure = Math.max(0, Math.round((b.bitis - b.baslangic) / 1000));
  const satirlar = [
    `## Koşu ${b.runId} (deneme ${b.deneme})`,
    '',
    `- Çalışan: ${b.calisanId}${b.projeId === null ? '' : ` · proje: ${b.projeId}`}`,
    `- Sağlayıcı: ${b.saglayici} · model: ${b.model} · hesap: ${b.hesapId}`,
    `- Sonuç: ${NEDEN_METNI[b.neden]}`,
    `- Süre: ${sure} sn`,
    `- Kullanım: giriş ${sayi(b.tokIn)} · çıkış ${sayi(b.tokOut)} · önbellek ${sayi(b.tokCache)}`,
    `- Maliyet (API eşdeğeri tahmini): ${b.maliyet === null ? 'bilinmiyor' : `$${b.maliyet.toFixed(4)}`}`,
  ];
  if (b.yerelKayit !== undefined) {
    satirlar.splice(1, 0, '', `**Yerel commit (host): ${b.yerelKayit ? 'kaydedildi' : 'atılmadı (koşullar uygun değildi)'}**`);
    if (COMMIT_BASARISIZ.test(b.metin)) {
      satirlar.splice(3, 0, '', '_Rapordaki commit başarısızlığı sağlayıcının kendi denemesine aittir; commit\'i host atar ve sonucu yukarıdadır._');
    }
  }
  if (b.uyari !== undefined) satirlar.push(`- Uyarı: ${b.uyari}`);
  if (b.reddedilenler.length > 0) satirlar.push(`- Reddedilen eylemler: ${b.reddedilenler.join(', ')}`);
  if (b.hata !== null) satirlar.push(`- Hata: ${b.hata}`);
  if (b.yanit?.trim()) satirlar.push('', '### Kullanıcının yanıtı', '', ...b.yanit.trim().split('\n').map((s) => `> ${s}`));
  const araMesajlar = b.araMesajlar?.map((m) => m.trim()).filter((m) => m.length > 0) ?? [];
  if (araMesajlar.length > 0) {
    satirlar.push('', '### Kullanıcının ara mesajı', '');
    araMesajlar.forEach((m, i) => {
      if (i > 0) satirlar.push('');
      satirlar.push(...m.split('\n').map((s) => `> ${s}`));
    });
  }
  if (b.degisiklik?.trim()) satirlar.push('', '### Değişiklik özeti', '', b.degisiklik.trimEnd());
  satirlar.push('', '### Rapor', '', b.metin.trim() === '' ? '_(rapor metni yok)_' : b.metin.trim(), '', '');
  return satirlar.join('\n');
}

/** Bölümü ekler; dosya yoksa başlıkla açar. Yazılan dosyanın yolunu döndürür. */
export async function raporEkle(ciktilarDizini: string, b: RaporBolumu): Promise<string> {
  if (!KIMLIK.test(b.gorevId)) throw new Error('Geçersiz görev kimliği (yol güvenliği)');
  await ozelDizinHazirla(ciktilarDizini);
  const dizin = join(ciktilarDizini, b.gorevId);
  await ozelDizinHazirla(dizin);
  const yol = join(dizin, RAPOR_DOSYASI);
  const dosya = await open(yol, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    const bilgi = await dosya.stat();
    if (!bilgi.isFile() || bilgi.nlink !== 1) throw new Error('Rapor özel bir dosya değil');
    await dosya.chmod(0o600);
    const baslik = bilgi.size === 0 ? `# Görev raporu ${b.gorevId}\n\n` : '';
    await dosya.appendFile(redact(baslik + raporBolumu(b)));
  } finally {
    await dosya.close();
  }
  return yol;
}
