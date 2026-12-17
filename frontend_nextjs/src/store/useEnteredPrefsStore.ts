import { create } from 'zustand';
import { DEFAULT_RATIO, MATCH_RATIOS, type MatchRatio } from '@/lib/formation/mt5Match';

/** Kişisel ayar "Girdiklerim" (1216-A9.10 = B): kendiliğinden bağlama eşiği, `entered_match` anahtarı (worker). `formation_rules` ve `rulesFingerprint()` dışındadır. */
export const parseRatio = (value: unknown): MatchRatio => {
  const v = (value as { ratio?: unknown } | null | undefined)?.ratio;
  return MATCH_RATIOS.find((r) => r === v) ?? DEFAULT_RATIO;
};

export const useEnteredPrefsStore = create<{ ratio: MatchRatio }>()(() => ({ ratio: DEFAULT_RATIO }));
