/**
 * ChartFo-Logo „Harmonik kanat“ (zwei Dreiecke, 1227-A1). Beide Farben kommen aus dem Theme (`--logo-teal`, `--primary`).
 * Die Symboldateien (favicon.ico, public/*icon*.png) zeigen dasselbe Zeichen auf dunklem Grund.
 */
export function AppLogo() {
  return (
    <svg data-testid="app-logo" viewBox="0 0 1024 1024" aria-hidden="true" className="size-8 shrink-0">
      <path className="fill-logo-teal" d="M86.53 896.25A31.47 31.47 0 0 1 41.53 858.94L272.28 145.69A31.47 31.47 0 0 1 330.37 141.31L561.12 602.82A31.47 31.47 0 0 1 548.05 644.51Z" />
      <path className="fill-primary" d="M520.06 645.58A31.47 31.47 0 0 1 506.80 599.43L716.57 284.77A31.47 31.47 0 0 1 771.80 290.12L981.58 793.59A31.47 31.47 0 0 1 939.62 834.38Z" />
    </svg>
  );
}
