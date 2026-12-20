// Keşif DNS sarmalı: yalnız sistem çözücüsüne sorar (HTTP yok). Sonuç veri olarak saklanır.
import { Resolver } from 'node:dns/promises';

export interface DnsCozucu {
  ns(ad: string): Promise<string[]>;
  mx(ad: string): Promise<string[]>;
  a(ad: string): Promise<string[]>;
  aaaa(ad: string): Promise<string[]>;
  cname(ad: string): Promise<string[]>;
}

/** `ENOTFOUND`/`ENODATA` çağırana hata olarak gider; toplayıcı onları boş sonuç sayar. */
export function sistemDnsCozucu(): DnsCozucu {
  const r = new Resolver({ timeout: 3000, tries: 2 });
  return {
    ns: (ad) => r.resolveNs(ad),
    mx: async (ad) => (await r.resolveMx(ad)).sort((x, y) => x.priority - y.priority).map((k) => k.exchange),
    a: (ad) => r.resolve4(ad),
    aaaa: (ad) => r.resolve6(ad),
    cname: (ad) => r.resolveCname(ad),
  };
}
