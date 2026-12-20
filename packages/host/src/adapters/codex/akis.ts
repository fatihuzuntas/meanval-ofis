// Koşu akışı durumu: ayrıştırılmış gövdeleri normalizer'dan geçirip yayar, raporu, kullanımı,
// ölümcül hatayı ve redleri toplar; süreç sonucunu `KosuSonucu`na çevirir.
import { redact, type KosuOlayi, type KosuOlayiGovdesi, type KosuSonucu } from '@ofis/contracts';
import { OlayGecersizHatasi, type Normalizer } from '../ortak/normalizer.js';
import type { SurecSonucu } from '../ortak/surecGrubu.js';
import { codexSatiriAyristir, dosyaDegisiklikYollari, OLUMCUL_OLMAYAN_KODLAR } from './ayristir.js';

export class CodexAkisi {
  rapor = '';
  kullanim: KosuSonucu['kullanim'];
  sessionId: string | undefined;
  olumcul: { mesaj: string; kod: string } | undefined;
  turTamam = false;
  readonly reddedilenler: string[] = [];
  /** `file_change` öğelerinin bildirdiği yollar (yerel commit sahipliği). */
  readonly degisenYollar = new Set<string>();
  /** Normalizer'ın reddettiği gövde sayısı (tanı için). */
  gecersiz = 0;
  private pid: number | undefined;
  private limitYayildi = false;
  /** İlk ölümcül hatanın redakte metni (sonuçta taşınır). */
  private olumculMetin: string | undefined;

  constructor(private readonly normalizer: Normalizer, private readonly yay: (o: KosuOlayi) => void) {}

  pidAyarla(pid: number | undefined): void {
    this.pid = pid;
  }

  satir(s: string): void {
    for (const yol of dosyaDegisiklikYollari(s)) this.degisenYollar.add(yol);
    for (const a of codexSatiriAyristir(s)) {
      if (a.sessionId !== undefined) {
        this.sessionId = a.sessionId;
        this.normalizer.oturumAyarla(a.sessionId);
      }
      this.gonder(a.govde);
    }
  }

  /** Gövdeyi yayar; yinelenen ölümcül hata ve ikinci limit olayı bastırılır. */
  gonder(g: KosuOlayiGovdesi): void {
    let govde = g;
    if (govde.type === 'started' && this.pid !== undefined) govde = { ...govde, pid: this.pid };
    if (govde.type === 'error' && !OLUMCUL_OLMAYAN_KODLAR.has(govde.kod ?? '')) {
      // Codex aynı hatayı üst düzey `error` ve `turn.failed` olarak iki kez verir (S2 kayıt 11).
      if (this.olumcul?.mesaj === govde.mesaj) return;
    }
    if (govde.type === 'rate_limit') {
      if (this.limitYayildi) return;
      this.limitYayildi = true;
    }
    if (govde.type === 'done') govde = { ...govde, rapor: this.rapor };
    let olay: KosuOlayi;
    try {
      olay = this.normalizer.normalle(govde);
    } catch (e) {
      if (!(e instanceof OlayGecersizHatasi)) throw e;
      this.gecersiz += 1;
      return;
    }
    this.kaydet(olay, govde);
    this.yay(olay);
  }

  private kaydet(olay: KosuOlayi, govde: KosuOlayiGovdesi): void {
    switch (olay.type) {
      case 'text': this.rapor = olay.text; break;
      case 'usage':
        this.kullanim = { in: olay.in, out: olay.out, ...(olay.cache === undefined ? {} : { cache: olay.cache }) };
        break;
      case 'done': this.turTamam = true; break;
      case 'tool_use':
        if (olay.phase === 'end' && olay.reddedildi === true) this.reddedilenler.push(olay.ozet);
        break;
      case 'error':
        // Karşılaştırma ham mesajla yapılır (yineleme bastırma); kayıtta redakte metin kalır.
        if (govde.type === 'error' && !OLUMCUL_OLMAYAN_KODLAR.has(olay.kod ?? '')) {
          this.olumcul ??= { mesaj: govde.mesaj, kod: olay.kod ?? 'saglayici_hatasi' };
          this.olumculMetin ??= olay.mesaj;
        }
        break;
      default: break;
    }
  }

  /** Süreç sonucundan koşu sonucu; gerekiyorsa son bir `error` olayı yayar. */
  sonuc(s: SurecSonucu): KosuSonucu {
    const taban = {
      rapor: this.rapor,
      cikisKodu: s.kod,
      reddedilenler: [...this.reddedilenler],
      ...(this.sessionId === undefined ? {} : { sessionId: this.sessionId }),
      ...(this.kullanim === undefined ? {} : { kullanim: this.kullanim }),
    };
    switch (s.neden) {
      case 'iptal': return { ...taban, durum: 'iptal' };
      case 'zamanAsimi':
        this.gonder({ type: 'error', mesaj: 'Codex koşusu zaman aşımına uğradı', kurtarilabilir: true, kod: 'zaman_asimi' });
        return { ...taban, durum: 'zamanAsimi', hata: 'zaman aşımı' };
      default: break;
    }
    if (this.olumcul !== undefined) {
      return { ...taban, durum: this.olumcul.kod === 'limit' ? 'limitli' : 'hata', hata: this.olumculMetin ?? redact(this.olumcul.mesaj) };
    }
    if (s.neden === 'cikti' && s.kod === 0 && this.turTamam) return { ...taban, durum: 'tamam' };
    const hata = surecHatasi(s, this.turTamam);
    this.gonder({ type: 'error', mesaj: hata, kurtarilabilir: false, kod: 'surec' });
    return { ...taban, durum: 'hata', hata: redact(hata) };
  }
}

function surecHatasi(s: SurecSonucu, turTamam: boolean): string {
  switch (s.neden) {
    case 'baslatilamadi': return `Codex başlatılamadı (${s.hata ?? 'bilinmeyen'})`;
    case 'satirSiniri': return `Codex çıktı satırı sınırı aşıldı`;
    default: break;
  }
  if (s.hata !== undefined) return `Codex akışı işlenemedi (${s.hata})`;
  if (s.kod === 0 && !turTamam) return 'Codex akışı tur tamamlanmadan bitti';
  const neden = s.sinyal === null ? `çıkış kodu ${String(s.kod)}` : `sinyal ${s.sinyal}`;
  return `Codex hata ile bitti (${neden})`;
}
