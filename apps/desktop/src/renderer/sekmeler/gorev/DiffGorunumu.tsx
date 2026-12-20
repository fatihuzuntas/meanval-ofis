// Salt metin diff görünümü: her satır metin düğümü olarak çizilir, HTML yorumlanmaz (M3-U kuralı).
export type DiffSatirTuru = 'ekle' | 'sil' | 'baslik' | 'ust' | 'baglam';

export function diffSatirTuru(satir: string): DiffSatirTuru {
  if (satir.startsWith('+++') || satir.startsWith('---') || satir.startsWith('diff ') || satir.startsWith('index ')) return 'baslik';
  if (satir.startsWith('@@')) return 'ust';
  if (satir.startsWith('+')) return 'ekle';
  if (satir.startsWith('-')) return 'sil';
  return 'baglam';
}

const SATIR_SINIRI = 2000;

export function DiffGorunumu({ diff, etiket = 'Değişiklikler' }: { diff: string; etiket?: string }) {
  const satirlar = diff.split('\n');
  const gorunen = satirlar.slice(0, SATIR_SINIRI);
  return (
    <pre className="diff-gorunumu" role="region" aria-label={etiket} tabIndex={0}>
      {gorunen.map((s, i) => (
        // Sıra sabittir (yalnız okunur liste); metin React tarafından kaçışlanır.
        <span key={i} className={`diff-satir ${diffSatirTuru(s)}`}>{s}{'\n'}</span>
      ))}
      {satirlar.length > SATIR_SINIRI && <span className="diff-satir baslik">… {satirlar.length - SATIR_SINIRI} satır daha (kesildi)</span>}
    </pre>
  );
}
