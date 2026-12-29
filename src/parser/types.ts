/** What the SMS is about. */
export type Kind =
  | 'card_purchase'          // debit/credit card or Apple Pay purchase
  | 'instapay_purchase'      // "عملية شراء لحظي" (e.g. mobile recharge)
  | 'refund'                 // reversal / refund / cashback to an account or card
  | 'fee_refund'             // bank fee given back
  | 'atm_withdrawal'
  | 'cash_deposit'
  | 'instapay_out'           // IPN transfer sent (recipient not named)
  | 'instapay_in'            // IPN transfer received (sender named)
  | 'salary'
  | 'card_payment'           // paying the credit card from the account
  | 'account_transfer_out'   // English "account debited ... transfer to another account"
  | 'account_debit'          // anything else taken from the account: a cheque, a fee, a loan installment, a transfer
  | 'account_credit'         // anything else added to it
  | 'limit_change'           // the credit card's limit was changed (amount: the new one)
  | 'installment_plan'       // an existing purchase converted to installments
  | 'card_statement'
  | 'autopay_notice'
  | 'declined'
  | 'otp'
  | 'voucher'
  | 'promo'
  | 'info'
  | 'unknown';               // about money that moved, but not certain enough to book: kept, and its balance still counts

/** How the message affects the money picture. */
export type Effect =
  | 'spend'              // counts as spending
  | 'refund'             // reduces spending
  | 'income'
  | 'transfer_in'        // money from people (could be income or paybacks)
  | 'transfer_out'       // money to people / other wallets (decide per counterparty)
  | 'cash_withdrawal'    // account → cash
  | 'internal'           // between your own accounts (card payment, cash deposit)
  | 'info'               // useful data, no money moved
  | 'ignore';

export interface ParsedSms {
  kind: Kind;
  effect: Effect;
  amount?: number;
  currency?: string;
  merchant?: string;         // as written in the SMS (cleaned of extra spaces)
  counterparty?: string;     // person who sent an InstaPay transfer
  card?: string;             // last 4 digits of card or account
  occurredAt?: string;       // local Cairo time from the SMS body: YYYY-MM-DDTHH:MM
  balance?: number;          // account available balance after the transaction
  availableLimit?: number;   // credit card available limit after the transaction
  reference?: string;
  applePay?: boolean;
  accountCurrency?: string;  // the account itself is in another currency (e.g. a USD account), so it isn't one of yours in Millim
  loose?: true;              // read by its parts, because the wording isn't one we know: always worth a look
  extra?: Record<string, string | number>;
}
