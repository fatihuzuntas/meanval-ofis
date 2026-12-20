import { describe, expect, it } from 'vitest';
import * as sozlesme from '../src/index.js';
import type { Istek, Metod, Yanit } from '../src/index.js';

describe('@ofis/contracts iskelet', () => {
  it('barrel yüklenir', () => {
    expect(sozlesme).toBeTypeOf('object');
  });

  it('RPC tipleri derlenir', () => {
    const metod: Metod = 'ofis.durum';
    const istek: Istek = { v: 1, id: '1', method: metod, params: {} };
    const yanit: Yanit = { id: istek.id, ok: false, hata: { kod: 'YOK', mesaj: 'deneme' }, modRev: 0 };
    expect(yanit.ok).toBe(false);
  });
});
