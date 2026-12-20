// Gruplu sekme çubuğunda bir sekmeye gitmek: önce grup düğmesi, sonra sekme.
import { fireEvent, screen } from '@testing-library/react';
import { grupBul, TUM_SEKMELER } from '../../src/renderer/kabuk/sekmeler.js';

export function sekmeyeGit(ad: string): HTMLElement {
  const s = TUM_SEKMELER.find((x) => x.ad === ad);
  if (s === undefined) throw new Error(`bilinmeyen sekme: ${ad}`);
  const grup = grupBul(s.id);
  if (screen.queryByRole('tab', { name: new RegExp(`^${ad}`) }) === null) fireEvent.click(document.getElementById(`grup-${grup.id}`) as HTMLElement);
  const sekme = screen.getByRole('tab', { name: new RegExp(`^${ad}`) });
  fireEvent.click(sekme);
  return sekme;
}
