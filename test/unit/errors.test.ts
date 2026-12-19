import { describe, expect, it } from 'vitest';
import { TypedError, assert, typedError } from '../../src/util/errors.js';

describe('TypedError', () => {
  it('carries code + details through toJSON', () => {
    const e = new TypedError('POLICY_DENIED', 'nope', { rule: 'mode' });
    expect(e.name).toBe('TypedError');
    expect(e.code).toBe('POLICY_DENIED');
    expect(e.message).toBe('nope');
    expect(e.toJSON()).toEqual({ error: 'POLICY_DENIED', message: 'nope', details: { rule: 'mode' } });
  });

  it('omits details when absent', () => {
    expect(new TypedError('INTERNAL', 'x').toJSON()).toEqual({ error: 'INTERNAL', message: 'x' });
  });

  it('is an instanceof Error', () => {
    expect(new TypedError('VALIDATION', 'v')).toBeInstanceOf(Error);
  });
});

describe('typedError (fail-closed normalization)', () => {
  it('passes TypedError through untouched', () => {
    const e = new TypedError('VALIDATION', 'v');
    expect(typedError(e)).toBe(e);
  });

  it('wraps Error subclasses as INTERNAL with cause name', () => {
    const e = typedError(new TypeError('t'));
    expect(e.code).toBe('INTERNAL');
    expect(e.details?.cause).toBe('TypeError');
  });

  it('wraps non-Error values as INTERNAL', () => {
    const s = typedError('boom');
    expect(s.code).toBe('INTERNAL');
    expect(s.message).toBe('boom');
    expect(typedError(null).code).toBe('INTERNAL');
    expect(typedError(undefined).code).toBe('INTERNAL');
  });
});

describe('assert', () => {
  it('passes truthy values silently', () => {
    expect(() => assert(1, 'VALIDATION', 'ok')).not.toThrow();
    expect(() => assert('x', 'VALIDATION', 'ok')).not.toThrow();
  });

  it('throws TypedError with the given code + details on falsy', () => {
    try {
      assert(false, 'POLICY_DENIED', 'denied', { rule: 'x' });
      expect.unreachable('assert should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(TypedError);
      const te = e as TypedError;
      expect(te.code).toBe('POLICY_DENIED');
      expect(te.message).toBe('denied');
      expect(te.details).toEqual({ rule: 'x' });
    }
  });
});