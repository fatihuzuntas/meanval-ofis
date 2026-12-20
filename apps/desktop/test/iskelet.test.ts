import { describe, expect, it } from 'vitest';
import { MAIN_SURECI } from '../src/index.js';

describe('@ofis/desktop iskelet', () => {
  it('main yer tutucusu yüklenir', () => {
    expect(MAIN_SURECI).toBe('main');
  });
});
