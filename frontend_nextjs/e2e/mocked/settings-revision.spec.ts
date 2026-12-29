/** SET-08 · Ayar sürümü (denetim 1227-A3 bulgu 46): eski bir sayfa, başka cihazın değişikliğini geri alamaz. */
import { DEMO_ID, expect, makeZone, openSetup, test } from '../fixtures/test';
import { msg } from '../fixtures/i18n';
import type { MockWorker } from '../fixtures/test';

const zoneA = () => makeZone({ min_price: 80, max_price: 95 });
const zoneB = () => makeZone({ id: 'zone-b', symbol: 'XAUUSD', min_price: 10, max_price: 20 });
const storedIds = (worker: MockWorker) => worker.zonesOf(DEMO_ID).map((z) => z.id);

test.describe('SET-08 Ayar sürümü', () => {
  test.beforeEach(({ worker }) => worker.setZones(DEMO_ID, [zoneA(), zoneB()]));

  test('başka cihaz bölge sildiyse „hepsini kaydet“ onu geri koymaz; yeniden yükleme sunucudaki hâli getirir', { tag: '@SET-08' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('99');
    worker.setZones(DEMO_ID, [zoneA()]); // zweites Gerät löscht B

    await dashboard.saveAll.click();

    const conflict = page.getByTestId('settings-conflict');
    await expect(conflict).toContainText(msg('settings.conflict.text'));
    expect(storedIds(worker)).toEqual([zoneA().id]);
    expect(worker.zonesOf(DEMO_ID)[0].max_price).toBe(95);
    // die Eingaben bleiben stehen
    await expect(dashboard.zoneField(msg('zone.field.maxPrice'))).toHaveValue('99');
    await expect(page.getByTestId('zone-card')).toHaveCount(2);

    await conflict.getByRole('button', { name: msg('settings.conflict.reload') }).click();
    await expect(conflict).toBeHidden();
    await expect(page.getByTestId('zone-card')).toHaveCount(1);
    await expect(dashboard.zone()).toContainText('80 – 95');
    // der neue Stand ist der Vergleichsstand: nichts gilt als ungespeichert
    await expect(page.getByTestId('unsaved-bar')).toBeHidden();
  });

  test('eigene Setup- und Alles-Speicherungen nacheinander bleiben ohne Konflikt', { tag: '@SET-08' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('96');
    await dashboard.zone().getByTestId('zone-save').click();
    await expect.poll(() => worker.zonesOf(DEMO_ID)[0].max_price).toBe(96);
    // die Karte schließt erst mit der Antwort: sonst sieht openSetup das alte, noch offene Formular
    await expect(dashboard.zone().getByTestId('zone-edit')).toBeVisible();
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('97');
    await dashboard.saveAll.click();
    await expect.poll(() => worker.zonesOf(DEMO_ID)[0].max_price).toBe(97);
    // die Karte schließt erst mit der Antwort: sonst sieht openSetup das alte, noch offene Formular
    await expect(dashboard.zone().getByTestId('zone-edit')).toBeVisible();
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('98');
    await dashboard.saveAll.click();
    await expect.poll(() => worker.zonesOf(DEMO_ID)[0].max_price).toBe(98);
    await expect(page.getByTestId('settings-conflict')).toBeHidden();
  });

  test('bayat sayfadaki tek bölge kaydı sürümü benimsemez: sonraki „hepsini kaydet“ yine reddedilir', { tag: '@SET-08' }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    worker.setZones(DEMO_ID, [zoneA()]);
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('96');
    await dashboard.zone().getByTestId('zone-save').click();
    await expect.poll(() => worker.zonesOf(DEMO_ID)[0].max_price).toBe(96);

    // die Karte schließt erst mit der Antwort: sonst sieht openSetup das alte, noch offene Formular
    await expect(dashboard.zone().getByTestId('zone-edit')).toBeVisible();
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('97');
    await dashboard.saveAll.click();

    await expect(page.getByTestId('settings-conflict')).toBeVisible();
    expect(storedIds(worker)).toEqual([zoneA().id]);
  });

  test('başka cihazın sildiği bölgenin kart kaydı onu geri koymaz, uyarı çıkar', { tag: ['@SET-08', '@ZON-11'] }, async ({ page, worker, dashboard }) => {
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('96');
    worker.setZones(DEMO_ID, [zoneB()]);
    await dashboard.zone().getByTestId('zone-save').click();

    const conflict = page.getByTestId('settings-conflict');
    await expect(conflict).toContainText(msg('settings.conflict'));
    expect(storedIds(worker)).toEqual(['zone-b']);
    await conflict.getByRole('button', { name: msg('settings.conflict.reload') }).click();
    await expect(conflict).toBeHidden();
    await expect(page.getByTestId('zone-card')).toHaveCount(1);
  });

  test('sürüm vermeyen eski worker: kayıt bugünkü gibi çalışır', { tag: '@SET-08' }, async ({ page, worker, dashboard }) => {
    worker.withoutRevision = true;
    await dashboard.open(DEMO_ID);
    await openSetup(dashboard.zone());
    await dashboard.zoneField(msg('zone.field.maxPrice')).fill('96');
    await dashboard.saveAll.click();
    await expect.poll(() => worker.zonesOf(DEMO_ID)[0].max_price).toBe(96);
    await expect(page.getByTestId('settings-conflict')).toBeHidden();
  });
});
