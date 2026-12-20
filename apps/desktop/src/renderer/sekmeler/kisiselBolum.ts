// Kişisel sekmesinin alt bölümleri: sekme içi seçim ve ⌘K paleti aynı listeyi kullanır.
export type KisiselBolum = 'bugun' | 'takvim' | 'notlar' | 'finans' | 'ilan';

export const KISISEL_BOLUMLERI: readonly { readonly id: KisiselBolum; readonly ad: string }[] = [
  { id: 'bugun', ad: 'Bugün' }, { id: 'takvim', ad: 'Takvim' }, { id: 'notlar', ad: 'Notlar' }, { id: 'finans', ad: 'Finans' },
  { id: 'ilan', ad: 'İş ilanları' },
];

/** Dış bölüm isteği: sayac her yeni istekte artar. */
export interface KisiselIstegi { readonly bolum: KisiselBolum; readonly sayac: number }
