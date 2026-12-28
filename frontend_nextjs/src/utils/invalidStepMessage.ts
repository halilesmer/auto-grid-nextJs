import { t } from '@/i18n';
import type { ZoneSettings } from '@/store/types';
import type { InvalidStep } from './zoneHelpers';

/** ENG-36: Meldung, welches Symbol, Setup und Feld das Speichern verhindert. */
export function invalidStepMessage({ zone, setup, field }: InvalidStep & { zone: ZoneSettings; setup: number }): string {
  const byLoss = !!zone.step_by_loss;
  const split = zone.order_type === 'BOTH' && !zone.sync_buy_sell;
  let label: string;
  if (field === 'sell_grid_step') label = t(byLoss ? 'zone.field.sellGridLoss' : 'zone.field.sellGrid');
  else if (split) label = t(byLoss ? 'zone.field.buyGridLoss' : 'zone.field.buyGrid');
  else label = t(byLoss ? 'zone.field.gridStepLoss' : 'zone.field.gridStep');
  return t('zone.alert.invalidStep', { symbol: zone.symbol, setup, field: label });
}
