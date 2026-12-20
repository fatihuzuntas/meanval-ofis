// Görev/onay olaylarının Mac bildirimi (Faz 5.3): `onay.bekliyor` ve `gorev.bitti` olaylarında
// masaüstüne nötr (adsız, eylemsiz) bildirim iter; `gorev_bitti` yalnız kullanıcı görevinde. Kayıt modu ve tekilleştirmeyi MacKanali yönetir.
import type { KayitliOlay, MacBildirimYuku, MacTeslimDurumu, OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';

const GECERLILIK_MS = 10 * 60_000;
const KOSU_SAYISI_SQL = 'SELECT COUNT(*) AS n FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?';

export interface GorevBildirimiKurulumu {
  mac: { gonder(yuk: MacBildirimYuku, gecerlilikBitisMs: number): MacTeslimDurumu };
  etkin: () => OfisYaml | null;
  db: Pick<Db, 'get'>;
  saat: () => number;
  log: (s: string) => void;
}

export class GorevBildirimi {
  readonly #k: GorevBildirimiKurulumu;

  constructor(k: GorevBildirimiKurulumu) {
    this.#k = k;
  }

  /** Canlı olay dinleyicisi: ilgili türde nötr Mac bildirimi iter; hata yutulur ve loglanır. */
  olay(o: KayitliOlay): void {
    try {
      if (o.type === 'onay.bekliyor') {
        if (this.#k.etkin()?.ofis.macBildirim?.onay === false) return;
        const onayId = metinAlani(o, 'onayId') ?? String(o.id);
        this.#k.mac.gonder(
          { outboxId: `onay:${onayId}`, tur: 'onay_bekliyor', eylemler: [] },
          this.#k.saat() + GECERLILIK_MS,
        );
        return;
      }
      if (o.type === 'gorev.bitti') {
        if (this.#k.etkin()?.ofis.macBildirim?.gorevBitti === false) return;
        const gorevId = metinAlani(o, 'gorevId');
        if (gorevId === undefined) return;
        // Rutin/demo görevleri her bitişte Mac'i rahatsız etmesin (telefon push'uyla aynı kural).
        if (this.#k.db.get<{ s: string }>('SELECT source AS s FROM task WHERE id = ?', gorevId)?.s !== 'kullanici') return;
        const kosuSayisi = this.#k.db.get<{ n: number }>(KOSU_SAYISI_SQL, gorevId)?.n ?? 0;
        this.#k.mac.gonder(
          { outboxId: `gorev-bitti:${gorevId}:${kosuSayisi}`, tur: 'gorev_bitti', eylemler: [] },
          this.#k.saat() + GECERLILIK_MS,
        );
      }
    } catch {
      this.#k.log('Görev Mac bildirimi gönderilemedi');
    }
  }
}

function metinAlani(o: KayitliOlay, ad: string): string | undefined {
  const deger = (o as Record<string, unknown>)[ad];
  return typeof deger === 'string' && deger.length > 0 ? deger : undefined;
}
