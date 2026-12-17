import { axiosInstance } from '@/lib/api';
import type { Mt5Account, PositionLink } from '@/lib/formation/mt5Match';

export interface PositionsReply {
  accounts: Mt5Account[];
  links: PositionLink[];
}

export interface LinkBody {
  account_id: string;
  ticket: number;
  key: string | null;
  declined: boolean;
  manual: boolean;
}

/** /me/positions und /me/entered-trades/links: elle MT5 pozisyonları ve formasyon bağları (worker_python/src/api/entered_trades.py, FRM-79). Worker yalnız okur. */
export const enteredPositionsApi = {
  async positions(signal?: AbortSignal): Promise<PositionsReply> {
    return (await axiosInstance.get<PositionsReply>('/me/positions', { signal })).data;
  },
  async putLink(body: LinkBody): Promise<PositionLink> {
    return (await axiosInstance.post<{ link: PositionLink }>('/me/entered-trades/links', body)).data.link;
  },
  async unlink(accountId: string, ticket: number): Promise<PositionLink> {
    return (await axiosInstance.delete<{ link: PositionLink }>('/me/entered-trades/links', { params: { account_id: accountId, ticket } })).data.link;
  },
};
