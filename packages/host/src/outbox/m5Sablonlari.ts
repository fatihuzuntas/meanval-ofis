import { redact, sunum, type OfisYaml } from '@ofis/contracts';
import { z } from 'zod';
import type { OutboxKaydi } from './depo.js';

const Kimlik = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const Saglik = z.object({
  durum: z.enum(['saglikli', 'sagliksiz']), panelId: Kimlik.optional(), uygulamaId: Kimlik.optional(),
});
const Gorev = z.object({
  durum: z.literal('bitti'), ciktiSayisi: z.int().nonnegative(),
  gorevId: Kimlik.optional(), calisanId: Kimlik.optional(), projeId: Kimlik.optional(),
});
const OnayTurleri = {
  plan: 'Plan', dis_eylem: 'Dış eylem', 'git.push': 'Git push', deploy: 'Deploy', yayin: 'Yayın',
  mesaj: 'Mesaj', odeme: 'Ödeme', 'db.canli': 'Canlı veritabanı', 'silme.kalici': 'Kalıcı silme',
  'uzak.kabuk': 'Uzak komut', 'mcp.dis': 'MCP dış eylemi',
} as const;
const Onay = z.object({ tur: z.enum(Object.keys(OnayTurleri) as Array<keyof typeof OnayTurleri>),
  bekleyen: z.int().positive(), hatirlatma: z.boolean(), projeId: Kimlik.optional() });

interface Sunum {
  veri: OfisYaml | null;
  kayitModu: boolean;
  takmaAdlar: Readonly<Record<string, string>>;
}

function etiket(metin: string | undefined): string | null {
  if (!metin || /[@\r\n]|:\/\//.test(metin) || redact(metin) !== metin) return null;
  return metin.slice(0, 80);
}

function takmaAd(id: string | undefined, s: Sunum | undefined): string | null {
  if (!id || !s) return null;
  const gorunen = sunum(id, s);
  return typeof gorunen === 'string' && (!s.kayitModu || gorunen !== id) ? etiket(gorunen) : null;
}

function projeEtiketi(id: string | undefined, s: Sunum | undefined): string | null {
  if (!id || !s) return null;
  const proje = s.veri?.projeler?.[id];
  return etiket(proje?.takmaAd) ?? takmaAd(id, s);
}

export function m5BildirimSablonu(kayit: Pick<OutboxKaydi, 'topic' | 'sensitivity'>, yuk: unknown, s?: Sunum): string | null {
  // v4 §27.5: özel görev başlıksız, çalışan/proje adı olmadan; finans görevi hiç gönderilmez.
  if (kayit.sensitivity === 'ozel' && kayit.topic === 'task_done') return 'Kişisel görev bitti';
  if (kayit.sensitivity !== 'is') return null;
  let parcalar: Array<string | null>;
  if (kayit.topic === 'coolify_unhealthy') {
    const r = Saglik.safeParse(yuk);
    if (!r.success) return null;
    const { durum, panelId, uygulamaId } = r.data;
    parcalar = [durum === 'sagliksiz' ? 'Coolify · Uygulama sağlıksız' : 'Coolify · Uygulama yeniden sağlıklı',
      takmaAd(panelId, s), s?.kayitModu === false ? etiket(uygulamaId) : null];
  } else if (kayit.topic === 'task_done') {
    const r = Gorev.safeParse(yuk);
    if (!r.success) return null;
    const { gorevId, calisanId, projeId, ciktiSayisi } = r.data;
    const gorev = etiket(gorevId);
    const proje = projeId ? s?.veri?.projeler?.[projeId] : undefined;
    const calisan = proje?.hassas ? etiket(s?.veri?.calisanlar?.find(c => c.id === calisanId)?.rol) : takmaAd(calisanId, s);
    parcalar = ['İş tamamlandı', gorev ? `Görev ${gorev}` : null, calisan, `${ciktiSayisi} çıktı`];
  } else if (kayit.topic === 'approval_pending') {
    const r = Onay.safeParse(yuk);
    if (!r.success) return null;
    const { tur, bekleyen, hatirlatma, projeId } = r.data;
    const baslik = hatirlatma ? 'Onay hâlâ bekliyor' : 'Onay bekliyor';
    parcalar = [baslik, OnayTurleri[tur], projeEtiketi(projeId, s), `${bekleyen} bekleyen kart`, 'Masaüstünde açın'];
  } else return null;
  return redact(parcalar.filter(p => p !== null).join(' · '));
}
