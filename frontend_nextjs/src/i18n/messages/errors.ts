import { defineArea } from './define';

export default defineArea(
  {
    'error.timeout': 'istek zaman aşımına uğradı',
    'error.unreachable': 'worker’a ulaşılamıyor (VPS veya tünel çevrimdışı mı?)',
    'error.http': '(HTTP {status})',
  },
  {
    'error.timeout': 'request timed out',
    'error.unreachable': 'worker not reachable (VPS or tunnel offline?)',
    'error.http': '(HTTP {status})',
  },
  {
    'error.timeout': 'Zeitüberschreitung der Anfrage',
    'error.unreachable': 'Worker nicht erreichbar (VPS oder Tunnel offline?)',
    'error.http': '(HTTP {status})',
  },
);
