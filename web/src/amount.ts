// Reading an amount someone typed. Without any screen parts, so that the tests can use it.
import { plainText } from '../../src/statements/text.ts';

/**
 * What someone typed as an amount, also on an Arabic keyboard (١٢٬٥٠٠٫٥٠) or with a decimal comma (12500,5).
 * Not a number when it can't be told: a wrong guess here would be a wrong balance.
 */
export function amountIn(typed: string): number {
  const t = plainText(typed).replaceAll('−', '-').replace(/[^\d.,-]/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}
