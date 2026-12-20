// 002: kayıt modunun kalıcı durumu (v4 §28.4: host yeniden başlayınca mod ve revizyon korunur).
import type { Migration } from './index.js';

const SQL = `
CREATE TABLE kayit_modu(id INTEGER PRIMARY KEY CHECK(id = 1),
  acik INTEGER NOT NULL CHECK(acik IN (0, 1)),
  rev INTEGER NOT NULL CHECK(rev >= 0));
`;

export const kayitModu002: Migration = {
  surum: 2,
  ad: '002_kayit_modu',
  uygula(db) {
    db.exec(SQL);
  },
};
