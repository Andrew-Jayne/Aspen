import { Bind, type StateLeaf, View } from "aspen";
import BALANCE_HTML from "@/features/bank/balance.html?raw";

export function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

export const BalanceView = View.define({
  html: BALANCE_HTML,
  refs: { label: HTMLSpanElement, amount: HTMLElement },
  setup(view, props: { label: string; balance: StateLeaf<number> }) {
    view.refs.label.textContent = props.label;
    view.bind(Bind.text(props.balance, view.refs.amount, formatMoney));
  },
});
