/** ENG-36: ein ungültiger Grid-Schritt (leer, 0, negativ, kleiner als ein point) wird nicht gespeichert. */
import { DEMO_ID, expect, makeZone, openSetup, test, type Dashboard } from '../fixtures/test';
import { msg } from '../fixtures/i18n';

const invalidAlert = (field: string) => msg('zone.alert.invalidStep', { symbol: 'USOUSD', setup: 1, field });

/** Klickt „Kaydet“ am Setup und liefert den Text der Meldung. */
async function saveZoneAlert(dashboard: Dashboard): Promise<string> {
  const dialog = dashboard.page.waitForEvent('dialog');
  const click = dashboard.zone().getByTestId('zone-save').click();
  const shown = await dialog;
  const text = shown.message();
  await shown.accept();
  await click;
  return text;
}

test('Leerer Grid-Schritt: Feldfehler, weder Setup- noch Gesamtspeichern', { tag: '@ENG-36' }, async ({ worker, dashboard }) => {
  await dashboard.open(DEMO_ID);
  await openSetup(dashboard.zone());
  const grid = dashboard.zoneField(msg('zone.field.gridStep'));
  await grid.clear();
  await grid.blur();

  await expect(dashboard.zone().getByTestId('step-error')).toContainText(/0[.,]001/);
  await expect(grid).toHaveAttribute('aria-invalid', 'true');
  expect(await saveZoneAlert(dashboard)).toBe(invalidAlert(msg('zone.field.gridStep')));

  await dashboard.page.getByRole('button', { name: msg('saveBar.saveAll') }).click();
  await expect(dashboard.page.getByText(invalidAlert(msg('zone.field.gridStep'))).first()).toBeVisible();
  expect(worker.zonesOf(DEMO_ID)[0].grid_step).not.toBe(0);

  await grid.fill('0.25');
  await expect(dashboard.zone().getByTestId('step-error')).toHaveCount(0);
  await dashboard.saveAllSettings();
  await expect.poll(() => worker.zonesOf(DEMO_ID)[0].grid_step).toBe(0.25);
});

test('Nur sichtbare Felder: SELL-Schritt bei „BOTH ohne Sync“, Fraktal ohne Schritt', { tag: '@ENG-36' }, async ({ worker, dashboard }) => {
  worker.setZones(DEMO_ID, [makeZone({ order_type: 'BOTH', sync_buy_sell: false, sell_grid_step: 0 })]);
  await dashboard.open(DEMO_ID);
  await openSetup(dashboard.zone());
  await expect(dashboard.zone().getByTestId('step-error')).toHaveCount(1);
  await expect(dashboard.zoneField(msg('zone.field.sellGrid'))).toHaveAttribute('aria-invalid', 'true');

  await dashboard.zoneField(msg('zone.field.orderType')).selectOption('BUY');
  await expect(dashboard.zone().getByTestId('step-error')).toHaveCount(0);
});

test('Betrags-Modus: Betrag 0 wird nicht gespeichert', { tag: '@ENG-36' }, async ({ worker, dashboard }) => {
  worker.setZones(DEMO_ID, [makeZone({ step_by_loss: true, grid_step: 0 })]);
  await dashboard.open(DEMO_ID);
  await openSetup(dashboard.zone());
  await expect(dashboard.zone().getByTestId('step-error')).toContainText(/0[.,]01/);
  await dashboard.zoneField(msg('zone.field.takeProfitLoss')).fill('2');
  expect(await saveZoneAlert(dashboard)).toBe(invalidAlert(msg('zone.field.gridStepLoss')));
});

test('Alte Zone mit Schritt 0 blockiert das Pausieren einer anderen Zone nicht (1228-A6.1 = B)', { tag: '@ENG-36' }, async ({ worker, dashboard }) => {
  worker.setZones(DEMO_ID, [makeZone({ id: 'alt', grid_step: 0 }), makeZone({ id: 'gut', min_price: 120, max_price: 140 })]);
  await dashboard.open(DEMO_ID);
  const alerts: string[] = [];
  dashboard.page.on('dialog', async (dialog) => {
    alerts.push(dialog.message());
    await dialog.accept();
  });

  await dashboard.zone(1).getByRole('button', { name: msg('zone.header.ready') }).click();

  await expect.poll(() => worker.zonesOf(DEMO_ID)[1].is_active).toBe(false);
  expect(worker.zonesOf(DEMO_ID)[0].grid_step).toBe(0);
  expect(alerts).toEqual([]);
});
