const { imageVersionQuery } = require('./imageVersionQuery');
const productValidator = require('../validators/productValidator');
const eventValidator = require('../validators/eventValidator');
const communityProfileValidator = require('../validators/communityProfileValidator');

test('accepts no version or a positive integer, and refuses anything else', () => {
  expect(imageVersionQuery.validate({}).error).toBeUndefined();
  expect(imageVersionQuery.validate({ v: '3' }).value).toEqual({ v: 3 });
  for (const v of ['0', '-1', '1.5', 'abc', '']) {
    expect(imageVersionQuery.validate({ v }).error).toBeDefined();
  }
});

test('every image validator uses the one shared schema', () => {
  expect(productValidator.imageVersionQuery).toBe(imageVersionQuery);
  expect(eventValidator.imageVersionQuery).toBe(imageVersionQuery);
  expect(communityProfileValidator.imageVersionQuery).toBe(imageVersionQuery);
});
