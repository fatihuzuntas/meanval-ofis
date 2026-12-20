// Kaynak durumu metinleri (saf): şerit kuralı, ölçüm satırları, günlük satırları. Bayt GiB/MiB, Türkçe ondalık.
import type { KaynakDurumSonucu, KaynakGunlukTuru, KaynakKademesi } from '@ofis/contracts';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const ONDALIK = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const TAM = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });

export const KADEME_ETIKETI: Readonly<Record<KaynakKademesi, string>> = { normal: 'Normal', uyari: 'Uyarı', kritik: 'Kritik' };

const GUNLUK_ETIKETI: Readonly<Record<KaynakGunlukTuru, string>> = {
  bellek_kademe: 'Bellek kademesi',
  disk_kademe: 'Disk kademesi',
  pty_durakladi: 'Terminal çıktısı duraklatıldı',
  pty_surdu: 'Terminal çıktısı sürdü',
  uyku_uyanma: 'Uyku / uyanma',
  rss_ornek: 'Host bellek örneği',
};

export const GUNLUK_GOSTERIM_SINIRI = 20;

export function baytMetni(b: number | null): string {
  if (b === null) return 'bilinmiyor';
  if (b >= GIB) return `${ONDALIK.format(b / GIB)} GB`;
  return `${TAM.format(Math.round(b / MIB))} MB`;
}

export function saatMetni(iso: string): string {
  return new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export interface KaynakSeridiIcerigi {
  ton: 'uyari' | 'hata';
  satirlar: readonly string[];
}

/** Bellek ya da disk normal değilse şerit metinleri; ikisi de normalse null (şerit görünmez). */
export function kaynakSeridi(d: KaynakDurumSonucu): KaynakSeridiIcerigi | null {
  const satirlar: string[] = [];
  const bos = baytMetni(d.disk.bosBayt);
  if (d.disk.kademe === 'kritik') satirlar.push(`Disk dolu (5 GB altı): ${bos} boş — yeni terminal ve görev açılmıyor. Yer açın.`);
  else if (d.disk.kademe === 'uyari') satirlar.push(`Disk dolmak üzere: ${bos} boş — yeni terminal ve görevler 5 GB altında durur`);
  if (d.bellek.kademe === 'kritik') satirlar.push('Bellek kritik — 3B sahne duraklatıldı; yeni terminal açmadan önce onay istenir');
  else if (d.bellek.kademe === 'uyari') satirlar.push('Bellek baskısı yüksek — gizli terminallerin çizimi hafifletildi');
  if (satirlar.length === 0) return null;
  const kritik = d.disk.kademe === 'kritik' || d.bellek.kademe === 'kritik';
  return { ton: kritik ? 'hata' : 'uyari', satirlar };
}

export interface OlcumSatiri {
  ad: string;
  deger: string;
}

export function olcumSatirlari(d: KaynakDurumSonucu): readonly OlcumSatiri[] {
  const b = d.bellek;
  const takas = b.takasKullanilanBayt === null ? 'bilinmiyor'
    : b.takasToplamBayt === null ? baytMetni(b.takasKullanilanBayt) : `${baytMetni(b.takasKullanilanBayt)} / ${baytMetni(b.takasToplamBayt)}`;
  const t = d.terminal;
  return [
    { ad: 'Bellek', deger: `${KADEME_ETIKETI[b.kademe]}${b.basincDuzeyi === null ? '' : ` (düzey ${b.basincDuzeyi})`}` },
    { ad: 'Takas', deger: takas },
    { ad: 'Boş disk', deger: `${baytMetni(d.disk.bosBayt)} (${KADEME_ETIKETI[d.disk.kademe]})` },
    { ad: 'Host belleği (RSS)', deger: baytMetni(d.host.rssBayt) },
    { ad: 'Canlı terminal / kabuk', deger: `${t.canli} / ${t.kabuk}` },
    { ad: 'Çıktı duraklatma', deger: `${t.duraklamaSayisi} kez, toplam ${ONDALIK.format(t.duraklamaToplamMs / 1000)} sn` },
    { ad: 'Ölçüldü', deger: d.olculdu === null ? 'henüz ölçülmedi' : saatMetni(d.olculdu) },
  ];
}

export interface GunlukSatiri {
  anahtar: string;
  saat: string;
  metin: string;
}

/** Son kayıtlar, en yenisi üstte; yerel saat. */
export function gunlukSatirlari(d: KaynakDurumSonucu, sinir = GUNLUK_GOSTERIM_SINIRI): readonly GunlukSatiri[] {
  return d.gunluk.slice(-sinir).reverse().map((k, i) => ({
    anahtar: `${k.zaman}:${k.tur}:${i}`,
    saat: saatMetni(k.zaman),
    metin: k.ayrinti === undefined ? GUNLUK_ETIKETI[k.tur] : `${GUNLUK_ETIKETI[k.tur]}: ${k.ayrinti}`,
  }));
}
