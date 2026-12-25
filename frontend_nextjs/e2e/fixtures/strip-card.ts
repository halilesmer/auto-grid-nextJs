import { expect, type Locator } from '@playwright/test';

/** Formationstabelle: jede Summe steht mittig unter ihrer Zeitebene */
export async function expectTotalsUnderCells(card: Locator) {
  const mid = async (l: Locator) => { const b = (await l.boundingBox())!; return b.x + b.width / 2; };
  for (const tf of ['M15', 'H1', 'H4', 'D1']) {
    const off = (await mid(card.getByTestId(`strip-total-${tf}`))) - (await mid(card.locator(`[data-testid^="strip-cell-"][data-testid$="-${tf}"]`).first()));
    expect(Math.abs(off), `Summe ${tf}`).toBeLessThanOrEqual(2);
  }
}
