import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDiscount } from './price.mjs';

test('10% off 50.00 is 45.00', () => {
  assert.equal(applyDiscount(50, 10), 45);
});

test('0% off leaves the price unchanged', () => {
  assert.equal(applyDiscount(19.99, 0), 19.99);
});

test('rejects a discount over 100%', () => {
  assert.throws(() => applyDiscount(10, 150), RangeError);
});
