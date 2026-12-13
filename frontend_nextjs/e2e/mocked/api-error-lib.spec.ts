import { CanceledError } from 'axios';
import { expect, test } from '@playwright/test';
import { isAbortError } from '../../src/lib/apiError';

/**
 * FRM-54: Geçmiş penceresi kapanınca `controller.abort()` bekleyen `navigator.locks.request`'i sinyalin sebebiyle
 * (`DOMException` AbortError) reddeder. `isAbortError` bunu iptal saymazsa hata konsola düşer ve Next.js hata kutusu açılır.
 * Reine Funktionen, ohne Browser.
 */
test('isAbortError: axios iptali, sinyal sebebi ve elle atılan AbortError; başka hata değil', { tag: '@FRM-54' }, () => {
  const controller = new AbortController();
  controller.abort();
  expect(isAbortError(controller.signal.reason)).toBe(true);
  expect(isAbortError(new DOMException('aborted', 'AbortError'))).toBe(true);
  expect(isAbortError(new CanceledError())).toBe(true);
  expect(isAbortError(new Error('scan failed'))).toBe(false);
  expect(isAbortError(new DOMException('timed out', 'TimeoutError'))).toBe(false);
  expect(isAbortError(null)).toBe(false);
});
