import { describe, expect, it } from 'vitest';
import { isDepositaryReceipt } from './depositary';

describe('isDepositaryReceipt', () => {
  it.each([
    'Alibaba Group Holding Ltd. ADR',
    'Bilibili Inc. Sponsored ADR Class Z',
    'NIO Inc. American Depositary Shares, each representing one Class A ordinary share',
    'Hello Group Inc. Sponsored ADR',
    'Some Company Sponsored ADS',
    'Taiwan Semiconductor Manufacturing Company Ltd. American Depositary Receipts',
    'Foo Holdings Depositary Share',
    'Foo Holdings depositary receipt',
    'ADR Holdings',
    'Baidu (ADR)',
  ])('«%s» es un certificado de depósito', (name) => {
    expect(isDepositaryReceipt(name)).toBe(true);
  });

  it.each(['alibaba group adr', 'ALIBABA GROUP ADR', 'american depositary shares', 'ads'])(
    'no distingue mayúsculas (%s)',
    (name) => {
      expect(isDepositaryReceipt(name)).toBe(true);
    },
  );

  it.each([
    'Adrenalina Inc.',
    'Shadrach Resources',
    'Apple Inc.',
    'Nomadrix Corp.',
    'Adsorbent Technologies Inc.',
    'Roadrunner Holdings',
    'Depository Trust Company',
    'American Express Company',
    'Share Holdings Receipt Corp.',
    '',
  ])('«%s» no lo es (solo palabras completas)', (name) => {
    expect(isDepositaryReceipt(name)).toBe(false);
  });

  it('sin nombre (null o undefined) no lo es', () => {
    expect(isDepositaryReceipt(null)).toBe(false);
    expect(isDepositaryReceipt(undefined)).toBe(false);
  });
});
