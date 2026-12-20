// Kayıt modu sunumunun şema bilgisi: contracts şemalarındaki bütün enum/literal dizge değerleri ve nesne
// alan adları, dışa aktarılan şemalar gezilerek türetilir (elle liste yok, kayma olmaz). Şemalar ilk
// sunum çağrısında bir kez gezilir; döngüsel içe aktarma yalnız çağrı anında okunduğu için güvenlidir.
import * as tum from './index.js';
import { sunumSemaKaynagiBagla, type SemaKumeleri } from './sunum.js';

type ZodBenzeri = { _zod: { def: Record<string, unknown> } };

function semaMi(d: unknown): d is ZodBenzeri {
  if (typeof d !== 'object' || d === null || !('_zod' in d)) return false;
  const ic: unknown = d._zod;
  return typeof ic === 'object' && ic !== null && 'def' in ic && typeof ic.def === 'object' && ic.def !== null;
}

/** Verilen kökten ulaşılan şemaların enum değerleri ve alan adları (dışa açık: kayma testi kullanır). */
export function semaKumeleriniTopla(kokler: Iterable<unknown>): SemaKumeleri {
  const degerler = new Set<string>();
  const anahtarlar = new Set<string>();
  const gorulen = new Set<object>();
  const yigin: unknown[] = [...kokler];
  const dizgeleriEkle = (liste: Iterable<unknown>): void => {
    for (const d of liste) if (typeof d === 'string') degerler.add(d);
  };
  while (yigin.length > 0) {
    const d = yigin.pop();
    if (typeof d !== 'object' || d === null || gorulen.has(d)) continue;
    gorulen.add(d);
    if (!semaMi(d)) {
      yigin.push(...Object.values(d));
      continue;
    }
    const def = d._zod.def;
    const entries = def['entries'];
    const values = def['values'];
    const shape = def['shape'];
    const getter = def['getter'];
    if (def['type'] === 'enum' && typeof entries === 'object' && entries !== null) dizgeleriEkle(Object.values(entries));
    if (def['type'] === 'literal' && Array.isArray(values)) dizgeleriEkle(values);
    if (def['type'] === 'object' && typeof shape === 'object' && shape !== null) for (const k of Object.keys(shape)) anahtarlar.add(k);
    if (def['type'] === 'lazy' && typeof getter === 'function') yigin.push((getter as () => unknown)());
    yigin.push(...Object.values(def));
  }
  return { degerler, anahtarlar };
}

let onbellek: SemaKumeleri | undefined;
sunumSemaKaynagiBagla(() => (onbellek ??= semaKumeleriniTopla(Object.values(tum))));
