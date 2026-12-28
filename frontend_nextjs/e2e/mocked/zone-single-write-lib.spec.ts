/**
 * ZON-11 · Tek bölgenin duraklatılması ve kart kaydı diğer bölgenin değişikliğini geri almaz (denetim 1227-A3 bulgu 9).
 * İstemci mantığı, tarayıcısız; sahte worker gecikmeli yanıt verir.
 */
import { expect, test } from '@playwright/test';
import type { InternalAxiosRequestConfig } from 'axios';
import { createJSONStorage } from 'zustand/middleware';
import { axiosInstance } from '../../src/lib/api';
import { settingsFromWorker, settingsToWorker, type WorkerSettings } from '../../src/lib/symbolSetups';
import { zoneApi } from '../../src/services/zoneApi';
import { useConnectionStore } from '../../src/store/useConnectionStore';
import { useSettingsStore } from '../../src/store/useSettingsStore';
import type { GlobalSettings, ZoneSettings } from '../../src/store/types';

const ACCOUNT = '1001';
const zone = (id: string, symbol: string, extra: Partial<ZoneSettings> = {}) =>
  ({ id, symbol, is_active: true, lot_size: 0.01, ...extra }) as ZoneSettings;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let server: ZoneSettings[] = [];
let posts: string[] = [];
let states: string[] = [];
/** 'outdated' = tek bölge ucu olmayan eski worker */
let worker: 'current' | 'outdated' = 'current';

const memory = new Map<string, string>();
useConnectionStore.persist?.setOptions({
  storage: createJSONStorage(() => ({
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  })),
});

/** GET cevabı: her kurulum motor sırasını (index) taşır (worker symbol_setups.for_client). */
function clientSettings(): WorkerSettings {
  const grouped = settingsToWorker({ ZONES: server.map((z, index) => ({ ...z, index })) });
  return grouped as unknown as WorkerSettings;
}

const originalAdapter = axiosInstance.defaults.adapter;

async function adapter(config: InternalAxiosRequestConfig) {
  const url = config.url ?? '';
  const snapshot = clientSettings();
  await wait(20);
  const reply = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
  if (config.method === 'get') return reply({ settings: structuredClone(snapshot) });
  const body = JSON.parse(config.data as string);
  if (url.startsWith('/ui-state/')) {
    states.push(JSON.stringify(body.settings.states));
    return reply({});
  }
  posts.push(url);
  if (url === `/settings/${ACCOUNT}`) {
    server = (settingsFromWorker(body.settings) as GlobalSettings).ZONES;
    return reply({ status: 'saved' });
  }
  if (url === `/settings/${ACCOUNT}/zone` && worker === 'current') {
    const { id, zone: full, is_active } = body as { id: string; zone?: ZoneSettings; is_active?: boolean };
    if (full) server = server.some((z) => z.id === id) ? server.map((z) => (z.id === id ? full : z)) : [...server, full];
    else server = server.map((z) => (z.id === id ? { ...z, is_active: is_active! } : z));
    return reply({ status: 'saved', zone_ids: server.map((z) => z.id) });
  }
  // FastAPI'nin tanımadığı yol için cevabı
  return Promise.reject(Object.assign(new Error('Request failed with status code 404'), {
    isAxiosError: true,
    response: { status: 404, data: { detail: 'Not Found' }, statusText: 'Not Found', headers: {}, config },
  }));
}

test.beforeEach(() => {
  server = [zone('a', 'AAA'), zone('b', 'BBB')];
  posts = [];
  states = [];
  worker = 'current';
  useConnectionStore.setState({ baseUrl: 'http://fake.invalid', apiKey: '' });
  useSettingsStore.getState().resetSettings();
  axiosInstance.defaults.adapter = adapter;
});
test.afterAll(() => {
  axiosInstance.defaults.adapter = originalAdapter;
});

/** Art arda iki tıklama: ikincisi birincinin kaydı bitmeden başlar. */
const inQuickSuccession = (first: () => Promise<unknown>, second: () => Promise<unknown>) =>
  Promise.all([first(), wait(5).then(second)]);

const pause = async (id: string) =>
  zoneApi.toggleZoneActive(ACCOUNT, id, false, await zoneApi.getSettings(ACCOUNT));

test('art arda duraklatılan iki bölge de duraklatılmış kalır', { tag: '@ZON-11' }, async () => {
  await inQuickSuccession(() => pause('a'), () => pause('b'));
  expect(server.map((z) => [z.id, z.is_active])).toEqual([['a', false], ['b', false]]);
});

test('art arda kaydedilen iki kart birbirinin kaydını geri almaz', { tag: '@ZON-11' }, async () => {
  const save = async (id: string, symbol: string) =>
    zoneApi.saveZone(ACCOUNT, zone(id, symbol, { lot_size: 0.05 }));
  await inQuickSuccession(() => save('a', 'AAA'), () => save('b', 'BBB'));
  expect(server.map((z) => [z.id, z.lot_size])).toEqual([['a', 0.05], ['b', 0.05]]);
});

test('eski worker’da bütün liste yazılmaz: kayıt açık hata verir, motor durumu geri alınır', { tag: '@ZON-11' }, async () => {
  worker = 'outdated';
  await expect(zoneApi.saveZone(ACCOUNT, zone('a', 'AAA', { lot_size: 0.05 }))).rejects.toThrow('WORKER_OUTDATED');
  await expect(pause('a')).rejects.toThrow('WORKER_OUTDATED');
  expect(posts).toEqual([`/settings/${ACCOUNT}/zone`, `/settings/${ACCOUNT}/zone`]);
  expect(states).toEqual(['{"0":"PAUSE"}', '{"0":"START"}']);
  expect(server.map((z) => [z.is_active, z.lot_size])).toEqual([[true, 0.01], [true, 0.01]]);
});

test('kayıttan sonra motor sırası worker’ın bildirdiği sıradır', { tag: '@ZON-11' }, async () => {
  useSettingsStore.getState().setLoadedSettings(ACCOUNT, { ZONES: server } as GlobalSettings);
  await zoneApi.saveZone(ACCOUNT, zone('c', 'AAA'));
  expect(useSettingsStore.getState().engineOrder).toEqual(['a', 'b', 'c']);
});
