/** NWS-02 · Yalnız en son haber isteğinin cevabı uygulanır (denetim 1227-A3 bulgu 53). Store mantığı, tarayıcısız. */
import { expect, test } from '@playwright/test';
import { axiosInstance } from '../../src/lib/api';
import { DEFAULT_FILTER } from '../../src/lib/news';
import { useNewsStore } from '../../src/store/useNewsStore';

const realGet = axiosInstance.get;
test.afterAll(() => {
  axiosInstance.get = realGet;
});

for (const way of ['cevap', 'hata'] as const) {
  test(`boş süzgeçten sonra gelen eski ${way} yeni durumu ezmez`, { tag: '@NWS-02' }, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    axiosInstance.get = (async () => {
      await gate;
      if (way === 'hata') throw new Error('net');
      return { data: { events: [{ id: 1, time: new Date().toISOString() }] } };
    }) as unknown as typeof axiosInstance.get;
    useNewsStore.setState({ filter: DEFAULT_FILTER, events: [], loaded: false, failed: false });

    const old = useNewsStore.getState().fetchEvents({ lang: 'tr', currencies: ['USD'] });
    await useNewsStore.getState().fetchEvents({ lang: 'tr', currencies: [] });
    release();
    await old;

    expect(useNewsStore.getState().events).toEqual([]);
    expect(useNewsStore.getState().failed).toBe(false);
  });
}
