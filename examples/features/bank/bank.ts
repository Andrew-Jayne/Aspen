import { Dom, View } from "aspen";
import { BalanceView, formatMoney } from "@/features/bank/balance.ts";
import BANK_HTML from "@/features/bank/bank.html?raw";
import { grove } from "@/grove.ts";

const STARTING_BALANCE = 100;

export const BankView = View.define({
  html: BANK_HTML,
  refs: {
    balances: HTMLDivElement,
    amount: HTMLInputElement,
    transfer: HTMLButtonElement,
    reset: HTMLButtonElement,
    status: HTMLParagraphElement,
    movedAmount: HTMLElement,
    rollbackReason: HTMLSpanElement,
  },
  setup(view) {
    const { checking, savings } = grove.bank;
    const { status } = view.refs;

    // Child views unmount with this one.
    view.mount(BalanceView, view.refs.balances, {
      label: "Checking",
      balance: checking,
    });
    view.mount(BalanceView, view.refs.balances, {
      label: "Savings",
      balance: savings,
    });

    view.on(view.refs.transfer, "click", async () => {
      const amount = Number(view.refs.amount.value);
      if (Number.isFinite(amount) === false || amount <= 0) {
        Dom.showVariant(status, "invalid");
        return;
      }

      try {
        Dom.showVariant(status, "saving");
        // Both writes commit in one IndexedDB transaction, and listeners run
        // once at the end. The check comes after both writes on purpose:
        // throwing undoes them, so the overdrawn balance is never shown or
        // stored.
        await grove.transaction(() => {
          void checking.update(checking.value - amount);
          void savings.update(savings.value + amount);
          if (checking.value < 0) {
            throw new Error(
              `insufficient funds; checking would have been ${formatMoney(checking.value)}`,
            );
          }
        });
        view.refs.movedAmount.textContent = formatMoney(amount);
        Dom.showVariant(status, "moved");
      } catch (error) {
        view.refs.rollbackReason.textContent = (error as Error).message;
        Dom.showVariant(status, "rolledBack");
      }
    });

    view.on(view.refs.reset, "click", async () => {
      await grove.transaction(() => {
        void checking.update(STARTING_BALANCE);
        void savings.update(0);
      });
      Dom.showVariant(status, "reset");
    });
  },
});
