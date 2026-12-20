import { useState } from 'react';
import { IsKabul } from './IsKabul.js';
import { EkIsModu } from './ekis/EkIsModu.js';
export function IsKabulKabugu({ onayAc, tarifeAc }: { onayAc: (id: number) => void; tarifeAc: () => void }) {
  const [ekIs, setEkIs] = useState(false);
  return <><nav aria-label="İş kabul modu"><button type="button" aria-current={!ekIs ? 'page' : undefined} onClick={() => setEkIs(false)}>İş kabul</button> <button type="button" aria-current={ekIs ? 'page' : undefined} onClick={() => setEkIs(true)}>Ek iş</button></nav>{ekIs ? <EkIsModu onayAc={onayAc} tarifeAc={tarifeAc} /> : <><p role="note">Bu modda müşteri adı, alan adı ve iletişim bilgisi modele gider; tutarlar gizlenir.</p><IsKabul /></>}</>;
}
