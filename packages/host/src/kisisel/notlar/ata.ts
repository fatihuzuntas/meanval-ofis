// "Çalışana ata" (v4 §27.5): açık kullanıcı eylemi. Önizleme hedef proje, alıcı ve gönderilecek birebir
// metni gösterir; onay hash'e bağlanır. Yalnız o öğenin metni görev oluşturucuya gider; kasadaki başka
// öğe, sınıf ya da vade AI yoluna girmez. Görev `task.sensitivity='ozel'` olarak açılmalıdır (bağlayıcı sorumluluğu).
import { createHash, randomUUID } from 'node:crypto';
import { NOT_ATAMA_UYARISI, type NotAtaOnizleme, type NotAtaSonucu } from '@ofis/contracts';
import { ATA_ONEKI } from './depo.js';
import { NotHatasi, type NotKaydi } from './tipler.js';

export interface GorevOlusturGirdisi {
  calisanId: string;
  projeId?: string;
  /** Yalnız onaylanan öğe metni. */
  prompt: string;
  /** Görev kaydı bunu `task.sensitivity` olarak yazmalı; Telegram "Kişisel görev bitti" başlıksız gider. */
  sensitivity: 'ozel';
}

export type GorevOlusturucu = (g: GorevOlusturGirdisi, talepId: string) => Promise<{ gorevId: string }>;
export type AtamaGoreviniBul = (talepId: string) => string | undefined;

export interface AtaDepoGorunumu {
  al(id: string): NotKaydi | undefined;
  ataTalep(id: string, revizyon: number, talep: string): boolean;
  ataBitir(id: string, talep: string, gorevId: string | null): void;
  ataBekleyenler(): readonly { id: string; talep: string }[];
}

export const ataMetni = (o: Pick<NotKaydi, 'baslik' | 'govde'>): string =>
  (o.govde.trim() === '' ? o.baslik : `${o.baslik}\n\n${o.govde}`).trim();

function hashle(o: NotKaydi, calisanId: string, projeId: string | null): string {
  return createHash('sha256').update(JSON.stringify([o.id, o.revizyon, o.sinif, calisanId, projeId, ataMetni(o)]), 'utf8').digest('base64url');
}

function atanabilirOge(depo: AtaDepoGorunumu, id: string): NotKaydi {
  const o = depo.al(id);
  if (o === undefined) throw new NotHatasi('bulunamadi');
  // Sağlık sınıfı için yol yok: görev üretilmez, talep DB'ye de yazılmaz.
  if (o.sinif === 'saglik') throw new NotHatasi('saglik_atanamaz');
  return o;
}

export function ataServisiKur(
  depo: AtaDepoGorunumu, gorevOlustur: () => GorevOlusturucu | undefined,
  gorevBul: AtamaGoreviniBul | undefined, suren: Map<string, Promise<NotAtaSonucu>>,
) {
  function uzlastir(): void {
    if (gorevBul === undefined) return;
    for (const { id, talep } of depo.ataBekleyenler()) {
      if (!suren.has(id)) depo.ataBitir(id, talep, gorevBul(talep.slice(ATA_ONEKI.length)) ?? null);
    }
  }

  function onizle(g: { id: string; calisanId: string; projeId?: string | undefined }): NotAtaOnizleme {
    const o = atanabilirOge(depo, g.id);
    const projeId = g.projeId ?? null;
    return {
      id: o.id, calisanId: g.calisanId, projeId,
      metin: { sinif: o.sinif, deger: ataMetni(o) },
      onizlemeHash: hashle(o, g.calisanId, projeId), uyari: NOT_ATAMA_UYARISI,
    };
  }

  async function calistir(g: { id: string; calisanId: string; projeId?: string | undefined; onizlemeHash: string }): Promise<NotAtaSonucu> {
    const o = atanabilirOge(depo, g.id);
    if (o.gorevId !== null && !o.gorevId.startsWith(ATA_ONEKI)) return { id: o.id, gorevId: o.gorevId, tekrar: true };
    if (hashle(o, g.calisanId, g.projeId ?? null) !== g.onizlemeHash) throw new NotHatasi('onizleme_degisti');
    const olustur = gorevOlustur();
    if (olustur === undefined) throw new NotHatasi('gorev_baglantisi_yok');
    const talepId = randomUUID();
    const talep = `${ATA_ONEKI}${talepId}`;
    if (!depo.ataTalep(o.id, o.revizyon, talep)) throw new NotHatasi('ata_suruyor');
    let gorevId: string;
    try {
      ({ gorevId } = await olustur({
        calisanId: g.calisanId, ...(g.projeId === undefined ? {} : { projeId: g.projeId }),
        prompt: ataMetni(o), sensitivity: 'ozel',
      }, talepId));
    } catch {
      const varOlan = gorevBul?.(talepId);
      if (varOlan === undefined) {
        depo.ataBitir(o.id, talep, null);
        throw new NotHatasi('ata_basarisiz');
      }
      gorevId = varOlan;
    }
    depo.ataBitir(o.id, talep, gorevId);
    return { id: o.id, gorevId, tekrar: false };
  }

  return {
    onizle,
    uzlastir,
    /** Aynı öğenin eşzamanlı ya da tekrarlı onayı tek görev üretir (süren çağrı paylaşılır, biten `tekrar:true`). */
    ata(g: { id: string; calisanId: string; projeId?: string | undefined; onizlemeHash: string }): Promise<NotAtaSonucu> {
      const var_ = suren.get(g.id);
      if (var_ !== undefined) return var_.then(s => ({ ...s, tekrar: true }));
      uzlastir();
      const p = calistir(g).finally(() => { suren.delete(g.id); });
      suren.set(g.id, p);
      return p;
    },
  };
}
