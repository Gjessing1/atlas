import { expect, it } from 'vitest';
import { touchTarget } from './touchTarget.js';

it('grows a control sized by its text, keeping the contents in the middle', () => {
  expect(touchTarget({}).style).toEqual({ minHeight: 48, justifyContent: 'center' });
  expect(touchTarget({ flexDirection: 'row' }).style).toEqual({
    minHeight: 48,
    alignItems: 'center',
  });
});

it('keeps the shape of a control with its own height and reaches just outside it', () => {
  expect(touchTarget({ height: 44 })).toEqual({ hitSlop: { top: 2, bottom: 2 } });
  expect(touchTarget({ height: 20 })).toEqual({ hitSlop: { top: 4, bottom: 4 } });
  expect(touchTarget({ minHeight: 0 })).toEqual({ hitSlop: { top: 4, bottom: 4 } });
});

it('leaves a control that is already big enough alone', () => {
  expect(touchTarget({ height: 56 })).toEqual({});
  expect(touchTarget({ height: '100%' })).toEqual({});
});
