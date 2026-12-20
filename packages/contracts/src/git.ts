// Git kapısı sözleşmesi (plan §7.4, §7.6, §7.7; S4 spike): kanca onay isteği, atıf bulgusu,
// onaylı push kartı ve koşu öncesi anlık görüntü.
import { z } from 'zod';

const Sha = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
const RefAdi = z.string().min(1).max(500);

/** pre-push stdin satırı: `<yerel ref> <yerel sha> <uzak ref> <uzak sha>`. */
export const PushRefSemasi = z.strictObject({
  yerelRef: RefAdi,
  yerelSha: Sha,
  uzakRef: RefAdi,
  uzakSha: Sha,
});
export type PushRef = z.infer<typeof PushRefSemasi>;

/** Kanca rolünün `kanca.onayIste` parametresi (dağıtıcının ofis adımı gönderir). */
export const KancaOnayIstegiSemasi = z.strictObject({
  runId: z.string().min(1).max(200),
  kanca: z.literal('pre-push'),
  uzak: z.string().min(1).max(200),
  /** Kayıt modunda/loglarda gösterilmez; kartta host sunum katmanından geçer. */
  url: z.string().max(2000),
  refler: z.array(PushRefSemasi).min(1).max(100),
  commitSayisi: z.int().nonnegative(),
  /** Uzak dal silme (yerel sha sıfır) içeriyor mu. */
  silme: z.boolean(),
});
export type KancaOnayIstegi = z.infer<typeof KancaOnayIstegiSemasi>;

export const AtifKuraliSemasi = z.enum([
  'trailer-ai', 'ai-session-trailer', 'ai-eposta', 'generated-with-ai', 'robot-emoji',
]);
export type AtifKurali = z.infer<typeof AtifKuraliSemasi>;

export const AtifBulgusuSemasi = z.strictObject({
  kural: AtifKuraliSemasi,
  satirNo: z.int().positive(),
  eslesme: z.string(),
});
export type AtifBulgusu = z.infer<typeof AtifBulgusuSemasi>;

export const CommitAtifiSemasi = z.strictObject({
  sha: Sha,
  bulgular: z.array(AtifBulgusuSemasi).min(1),
});
export type CommitAtifi = z.infer<typeof CommitAtifiSemasi>;

/** Onaylı push kartı (§7.5 `git.push`): host yürütmeden önce ön kontrol + atıf taraması. */
export const GitPushKartiSemasi = z.strictObject({
  uzak: z.string().min(1),
  dal: z.string().min(1),
  /** Gönderilecek (uzak izleme dallarında olmayan) commit sayısı. */
  commitSayisi: z.int().nonnegative(),
  /** false → "Yürüt" düğmesi kapalı; nedenler ve atıflı commit'ler kartta. */
  izin: z.boolean(),
  nedenler: z.array(z.string()),
  /** Ör. "bu depoda pre-push kancası var, bu gönderimde çalışmaz". */
  uyarilar: z.array(z.string()),
  atifli: z.array(CommitAtifiSemasi),
});
export type GitPushKarti = z.infer<typeof GitPushKartiSemasi>;

export const GitPushSonucuSemasi = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), cikti: z.string() }),
  z.strictObject({ ok: z.literal(false), neden: z.string(), kart: GitPushKartiSemasi.optional() }),
]);
export type GitPushSonucu = z.infer<typeof GitPushSonucuSemasi>;

/** §7.7 koşu öncesi anlık görüntü; `run` satırına yazılır. */
export const AnlikGoruntuSemasi = z.discriminatedUnion('gitVar', [
  z.strictObject({ gitVar: z.literal(false) }),
  z.strictObject({
    gitVar: z.literal(true),
    /** Henüz commit'i olmayan depoda null. */
    preHead: Sha.nullable(),
    /** Ağaç kirliyse `git stash create` nesnesi; temizse null (ağaç değişmez). */
    preStash: Sha.nullable(),
  }),
]);
export type AnlikGoruntu = z.infer<typeof AnlikGoruntuSemasi>;
