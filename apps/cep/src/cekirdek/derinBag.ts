const EKRANLAR = ['bugun', 'isver', 'gorevler', 'soru', 'daha', 'projeler', 'onaylar', 'ortamlar', 'ayarlar'] as const;
const GOREV_ID_DESENI = /^[A-Za-z0-9._-]{1,64}$/;

export type DerinBagHedefi = { ekran: (typeof EKRANLAR)[number]; gorevId?: string };

export function bildirimHedefi(tur: string, etiket: string): DerinBagHedefi {
  if (tur === 'onay') return { ekran: 'onaylar' };
  if (tur === 'is' && etiket.startsWith('is-')) return { ekran: 'gorevler', gorevId: etiket.slice(3) };
  return { ekran: etiket === 'ortam' ? 'ortamlar' : 'bugun' };
}

export function derinBagYolu(hedef: DerinBagHedefi): string {
  const parca = new URLSearchParams({ ac: hedef.ekran });
  if (hedef.gorevId !== undefined) parca.set('g', hedef.gorevId);
  return `/#${parca}`;
}

export function derinBagAl(
  konum: { hash: string; pathname: string; search: string },
  gecmis: { state?: unknown; replaceState(veri: unknown, baslik: string, url: string): void },
): DerinBagHedefi | null {
  const parca = new URLSearchParams(konum.hash.slice(1));
  if (parca.has('e') || !parca.has('ac')) return null;
  gecmis.replaceState(gecmis.state ?? null, '', konum.pathname + konum.search);
  const ekran = EKRANLAR.find((ad) => ad === parca.get('ac'));
  const gorevId = parca.get('g');
  if (ekran === undefined || (gorevId !== null && !GOREV_ID_DESENI.test(gorevId))) return null;
  return gorevId === null ? { ekran } : { ekran, gorevId };
}
