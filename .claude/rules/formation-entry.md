---
paths:
  - "frontend_nextjs/src/lib/formation/**"
  - "frontend_nextjs/src/components/formation/**"
---

# Formation entry when a rule blocks it

Decision 1216-A14.1.2, Halil, 2026-12-16: "geçersiz demek halen bu formasyonun gerçekleşmeyeceği manasına gelmez" and "Yerine gelmiş olan bir formasyon artık giriş yerini göstermesi gerekiyor".

When a rule blocks the entry of a formation whose required rules hold (for example SIG-38 at the touch), the formation does not become invalid, is not hidden and does not stay valid without an entry: it stays forming, it waits for the reversal candle, and the trade block names the rule that blocked the entry.

```ts
// harmonicEntry.ts (Butterfly, Crab), simplified
const vetoed = atTouch && sig38Blocks(view, es, freeze.idx);
if (atTouch && !vetoed) return touchEntry();
const turn = firstTurn(env, tf, s, freeze.idx);
if (!turn) return { input: noEntry(vetoed ? SIG38_WAIT : o.reversalRule), waiting: true }; // verdict: forming
```
