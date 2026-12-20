// Gözlem künyesi: kaynak, zaman, güven ve eski veri uyarısı.
import { zamanMetni } from '../../ortak/bicim.js';

const KAYNAK: Readonly<Record<string, string>> = {
  kosu: 'Koşu', proc: 'Uygulama kaydı', lsof: 'Port gözlemi', ps: 'Süreç gözlemi',
  'argv-safe': 'Süreç sınıflandırması', coolify: 'Coolify', yokla: 'Yoklama',
  yok: 'Gözlem yok', yerel_dosya: 'Yerel dosya',
};
const KANIT = { verified: 'Doğrulandı', inferred: 'Tahmini eşleşme', unknown: 'Eşleşme belirsiz' };

interface GozlemBilgisi {
  source: string;
  observedAt: number | null;
  confidence: keyof typeof KANIT;
  stale: boolean;
}

export function Gozlem({ veri }: { veri: GozlemBilgisi }) {
  return <small className="ipucu">
    {KAYNAK[veri.source]} · {veri.observedAt === null ? 'Gözlem zamanı bilinmiyor' : zamanMetni(veri.observedAt)}
    {' · '}{KANIT[veri.confidence]}{veri.stale && <> · <strong>Eski veri</strong></>}
  </small>;
}
