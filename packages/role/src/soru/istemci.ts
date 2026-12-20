// Soru modeli adaptör arayüzü (mobil-uygulama §10): sağlayıcıdan bağımsız; araçsız, düşük çaba.
export type SoruMesaji = { rol: 'user' | 'assistant'; metin: string };

export type SoruAkisGirdisi = {
  model: string;
  maxTokens: number;
  sistem: string;
  mesajlar: readonly SoruMesaji[];
  sinyal: AbortSignal;
  parca: (metin: string) => void;
};

export type SoruAkisSonucu = {
  girdi: number;
  cikti: number;
  /** Sağlayıcı ret verdiyse `refusal`; diğerleri olduğu gibi. */
  durdurma: string | null;
};

/** Model hatası (hız sınırı, bağlantı, API): istemciye `soru_model_hatasi` olarak gider. */
export class SoruModelHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'SoruModelHatasi';
  }
}

/** İstemci koptu ve akış kesildi. */
export class SoruIptalHatasi extends Error {
  constructor() {
    super('iptal');
    this.name = 'SoruIptalHatasi';
  }
}

export interface SoruIstemcisi {
  akis(g: SoruAkisGirdisi): Promise<SoruAkisSonucu>;
}
