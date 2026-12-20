// Model / düşünme değişikliği (yanıt ve yönlendirme): kapalı `<details>`; ilk açılışta `calisan.liste` bir kez okunur.
// Kapalıyken hiçbir RPC çağrılmaz. Boş alan = değişiklik yok.
import { useId, useRef, useState } from 'react';
import { CalisanListeSonucuSemasi, type CalisanListeSonucu, type Effort } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { calisanModelleri, effortDesteklenir, EFFORT_SECENEKLERI, modelGecerliMi } from '../composer/kime.js';

export interface ModelEffortDegeri {
  model: string;
  effort: Effort | '';
}

export const BOS_MODEL_EFFORT: ModelEffortDegeri = { model: '', effort: '' };

/** Gönderilecek anahtarlar; seçim yoksa boş nesne (params bugünküyle aynı kalır). */
export function modelEffortParams(d: ModelEffortDegeri): { model?: string; effort?: Effort } {
  const model = d.model.trim();
  return { ...(model === '' ? {} : { model }), ...(d.effort === '' ? {} : { effort: d.effort }) };
}

export function modelEffortGecerliMi(d: ModelEffortDegeri): boolean {
  return modelGecerliMi(d.model.trim());
}

export function ModelEffortSecimi(
  { calisanId, deger, onDegis, pasif = false, yardim }: {
    calisanId: string;
    deger: ModelEffortDegeri;
    onDegis: (d: ModelEffortDegeri) => void;
    pasif?: boolean;
    yardim?: string;
  },
) {
  const { istemci, kayitModu } = useOfis();
  const kimlik = useId();
  const [kadro, setKadro] = useState<CalisanListeSonucu | null>(null);
  const istendi = useRef(false);
  if (kayitModu) return null;
  const modeller = calisanModelleri(kadro, calisanId);
  const model = deger.model.trim();
  const gecerli = modelGecerliMi(model);

  function acildi(acik: boolean) {
    if (!acik || istendi.current) return;
    istendi.current = true;
    void istemci.cagir('calisan.liste', {}, CalisanListeSonucuSemasi).then((s) => {
      if (s !== null && s.ok) setKadro(s.veri);
    });
  }

  return (
    <details className="model-effort" onToggle={(e) => acildi(e.currentTarget.open)}>
      <summary>Model / düşünme değiştir</summary>
      <div className="model-effort-alanlar">
        <label>
          <span className="ipucu">Model</span>
          <input
            value={deger.model} disabled={pasif} placeholder="boş = değişmez" list={modeller === null ? undefined : `${kimlik}-modeller`}
            aria-invalid={!gecerli} aria-describedby={gecerli ? undefined : `${kimlik}-ipucu`}
            onChange={(e) => onDegis({ ...deger, model: e.target.value })}
          />
        </label>
        {modeller !== null && (
          <datalist id={`${kimlik}-modeller`}>
            {modeller.map((m) => <option key={m.deger} value={m.deger} label={m.ad === '' ? m.deger : m.ad} />)}
          </datalist>
        )}
        <label>
          <span className="ipucu">Düşünme</span>
          <select value={deger.effort} disabled={pasif} onChange={(e) => onDegis({ ...deger, effort: e.target.value as Effort | '' })}>
            {EFFORT_SECENEKLERI.map((x) => (
              <option key={x.deger} value={x.deger} disabled={!effortDesteklenir(modeller, model, x.deger)}>{x.etiket}</option>
            ))}
          </select>
        </label>
      </div>
      {!gecerli && <p className="ipucu" id={`${kimlik}-ipucu`} role="status">Model adı geçersiz</p>}
      {yardim !== undefined && <p className="ipucu">{yardim}</p>}
    </details>
  );
}
