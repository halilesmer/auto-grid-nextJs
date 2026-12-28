/**
 * SET-07 · Yüklenmemiş ayarlar kaydedilmez (denetim 1227-A3 bulgu 8 ve 39). Store mantığı, tarayıcısız.
 */
import { expect, test } from '@playwright/test';
import { createJSONStorage } from 'zustand/middleware';
import { useConnectionStore } from '../../src/store/useConnectionStore';
import { useSettingsStore } from '../../src/store/useSettingsStore';
import type { ZoneSettings } from '../../src/store/types';

const zone = (id: string, symbol: string) => ({ id, symbol }) as ZoneSettings;
let sent: unknown[] = [];
const realFetch = globalThis.fetch;

// Node'da `localStorage` yok. Depo store'a doğrudan verilir: aynı işçide store'u daha önce başka bir dosya yüklemiş olabilir
const memory = new Map<string, string>();
// CI Node’unda `localStorage` hiç yoktur: o zaman `persist` alanı da oluşmaz ve `setState` yine çalışır
useConnectionStore.persist?.setOptions({
  storage: createJSONStorage(() => ({
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  })),
});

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
