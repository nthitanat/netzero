import { fetchAllPages } from './paging';

const page = (length, start = 0) => Array.from({ length }, (_, index) => ({ id: start + index }));

test('stops after a short page', async () => {
  const fetchPage = jest
    .fn()
    .mockResolvedValueOnce(page(100, 0))
    .mockResolvedValueOnce(page(100, 100))
    .mockResolvedValueOnce(page(3, 200));

  const items = await fetchAllPages(fetchPage);

  expect(items).toHaveLength(203);
  expect(items[202]).toEqual({ id: 202 });
  expect(fetchPage.mock.calls).toEqual([
    [{ limit: 100, offset: 0 }],
    [{ limit: 100, offset: 100 }],
    [{ limit: 100, offset: 200 }]
  ]);
});

test('throws when every page is full', async () => {
  const fetchPage = jest.fn().mockResolvedValue(page(100));

  await expect(fetchAllPages(fetchPage, { maxPages: 2 })).rejects.toThrow(
    'The collection has more than 200 items'
  );
  expect(fetchPage).toHaveBeenCalledTimes(2);
});
