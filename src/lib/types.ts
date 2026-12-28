export type ContractType =
  | "DIGITEVEN"
  | "DIGITODD"
  | "DIGITOVER"
  | "DIGITUNDER"
  | "DIGITMATCH"
  | "DIGITDIFF";

export type AccountKind = "demo" | "real";

export type LossMode = "until-win" | "reanalyze";

export interface Tick {
  epoch: number;
  quote: number;
}

export interface DerivAccount {
  account_id: string;
  balance: number;
  currency: string;
  group: string;
  status: string;
  account_type: AccountKind;
}

export interface Signal {
  id: string;
  contractType: ContractType;
  barrier?: string;
  label: string;
  score: number;
  hitRate: number;
  breakEven: number;
  sample: number;
  reason: string;
  ready: boolean;
}

export interface TradePlan {
  accountKind: AccountKind;
  stake: number;
  martingale: boolean;
  martingaleFactor: number;
  maxSteps: number;
  tradeCount: number;
  lossMode: LossMode;
  stopLoss: number;
  takeProfit: number;
}

export interface SettledTrade {
  id: string;
  contractId: number;
  symbol: string;
  label: string;
  stake: number;
  profit: number;
  status: "won" | "lost";
  accountKind: AccountKind;
  at: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}
