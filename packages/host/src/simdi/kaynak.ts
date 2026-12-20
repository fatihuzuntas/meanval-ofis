// M13 Şu An CPU/bellek (plan §24): `ps -o pid=,pcpu=,rss=,lstart=` yalnız ofis süreçleri (ÇALIŞTIR
// grubu, ofis koşusu) ve doğrulanmış dış CLI pid'leri için. Komut satırı/env/argv okunmaz ve saklanmaz;
// PID yeniden kullanımına karşı başlangıç zamanı eşleşmeyen satır alınmaz. Salt okur, sinyal yok.
import type { SimdiSureci, SimdiSurecKaynagi } from '@ofis/contracts';
import { lstartCoz, type KomutCalistirici } from '../surec/gozlem.js';
import { surecAnahtari } from './surecler.js';

const PS = '/bin/ps';
const TARIH = '[A-Z][a-z]{2}\\s+[A-Z][a-z]{2}\\s+\\d{1,2}\\s+\\d{2}:\\d{2}:\\d{2}\\s+\\d{4}';
const SATIR = new RegExp(`^\\s*(\\d+)\\s+(\\d+(?:[.,]\\d+)?)\\s+(\\d+)\\s+(${TARIH})\\s*$`);
const GRUP = 100;

export type KaynakGozlemi = Map<string, Omit<SimdiSurecKaynagi, 'observedAt'>>;

/** pid+başlangıç anahtarıyla CPU yüzdesi ve RSS (MB). Okunamazsa null. */
export async function kaynaklariGozle(calistir: KomutCalistirici, surecler: readonly SimdiSureci[]): Promise<KaynakGozlemi | null> {
  const tekil = new Map(surecler.map(s => [s.pid, s] as const));
  const pidler = [...tekil.keys()];
  const sonuc: KaynakGozlemi = new Map();
  for (let i = 0; i < pidler.length; i += GRUP) {
    const parca = pidler.slice(i, i + GRUP);
    const r = await calistir(PS, ['-ww', '-p', parca.join(','), '-o', 'pid=,pcpu=,rss=,lstart=']);
    // ps, listedeki bir pid bitmişse 1 döner; çıktı yine okunur.
    if (r.kod !== 0 && r.kod !== 1) return null;
    for (const satir of r.cikti.split('\n')) {
      const e = SATIR.exec(satir);
      const s = e ? tekil.get(Number(e[1])) : undefined;
      if (!e || !s || lstartCoz(e[4] ?? '') !== s.baslangic) continue;
      const cpu = Number((e[2] ?? '').replace(',', '.'));
      const rssKb = Number(e[3]);
      if (!Number.isFinite(cpu) || !Number.isFinite(rssKb)) continue;
      sonuc.set(surecAnahtari(s), { cpuYuzde: Math.round(cpu * 10) / 10, bellekMb: Math.round(rssKb / 102.4) / 10 });
    }
  }
  return sonuc;
}

/** Birden çok sürecin (uygulama grubu) toplamı; hiçbiri ölçülmediyse null. */
export function kaynakTopla(surecler: readonly SimdiSureci[], g: KaynakGozlemi | null, observedAt: number | null):
  SimdiSurecKaynagi | null {
  if (g === null || observedAt === null) return null;
  let cpu = 0;
  let mb = 0;
  let olculen = 0;
  for (const s of surecler) {
    const k = g.get(surecAnahtari(s));
    if (k === undefined) continue;
    cpu += k.cpuYuzde;
    mb += k.bellekMb;
    olculen++;
  }
  return olculen === 0 ? null : { cpuYuzde: Math.round(cpu * 10) / 10, bellekMb: Math.round(mb * 10) / 10, observedAt };
}
