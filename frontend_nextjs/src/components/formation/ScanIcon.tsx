/** Magnifier with a zigzag: "search formations" (1218-A1). No text beside it; the button carries a hint */
export function ScanIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <circle cx="11" cy="11" r="7.5" />
      <path d="m21 21-4.2-4.2" />
      <path d="M7 13l2.5-3.5 2 2.5L15 8" />
    </svg>
  );
}
