import { Bind, type StateLeaf, View } from "aspen";
import BALANCE_HTML from "@/features/bank/balance.html?raw";

export function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

// One view, mounted once per account. Refs are scoped to each instance, so
// the two copies never collide the way two copies of an id would.
export const BalanceView = View.define({
  html: BALANCE_HTML,
  refs: { label: HTMLSpanElement, amount: HTMLElement },
  setup(view, props: { label: string; balance: StateLeaf<number> }) {
    view.refs.label.textContent = props.label;
    view.bind(Bind.text(props.balance, view.refs.amount, formatMoney));
  },
});
