/**
 * SET-07 · Yüklenmemiş ayarlar kaydedilmez (denetim 1227-A3 bulgu 8 ve 39). Store mantığı, tarayıcısız.
 */
import '../fixtures/local-storage';
import { expect, test } from '@playwright/test';
import { useConnectionStore } from '../../src/store/useConnectionStore';
import { useSettingsStore } from '../../src/store/useSettingsStore';
import type { ZoneSettings } from '../../src/store/types';

const zone = (id: string, symbol: string) => ({ id, symbol }) as ZoneSettings;
let sent: unknown[] = [];
const realFetch = globalThis.fetch;

test.beforeEach(() => {
  sent = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(init?.body ?? 'null'));
    return { ok: true, json: async () => ({}) };
  }) as unknown as typeof fetch;
  useConnectionStore.setState({ baseUrl: 'http://fake.invalid', apiKey: '' });
  useSettingsStore.getState().resetSettings();
});
test.afterAll(() => {
  globalThis.fetch = realFetch;
});

test('başarısız yüklemeden sonra bölge eklenip hepsi kaydedilirse worker’a hiçbir şey gitmez', { tag: '@SET-07' }, async () => {
  useSettingsStore.getState().setSettings(null); // GET başarısız: store boş
  useSettingsStore.getState().setZones((prev) => [...prev, zone('neu', 'CCC')]);
  await useSettingsStore.getState().mergeAndSaveSettings('1001').catch(() => {});
  expect(sent).toEqual([]);
});

test('başka hesabın yüklü ayarları seçili hesaba kaydedilmez', { tag: '@SET-07' }, async () => {
  useSettingsStore.getState().setLoadedSettings('1001', { ORDER_TYPE: 'BUY', SYMBOL: '', LOOP_INTERVAL_SECONDS: 1, ZONES: [] });
  await useSettingsStore.getState().mergeAndSaveSettings('2002').catch(() => {});
  expect(sent).toEqual([]);
});

test('yükleme bitmeden aralık ya da bölge değişikliği boş ayar nesnesi kurmaz', { tag: '@SET-07' }, () => {
  useSettingsStore.getState().setSettings(null); // hesap değişti, GET sürüyor
  useSettingsStore.getState().setGlobalSettings({ LOOP_INTERVAL_SECONDS: 5 });
  expect(useSettingsStore.getState().settings).toBeNull();
  useSettingsStore.getState().setZones([zone('neu', 'CCC')]);
  expect(useSettingsStore.getState().settings).toBeNull();
});
