/**
 * Reads a whole collection through successive pages (NetZero architecture rule 10).
 *
 * @param {(page: { limit: number, offset: number }) => Promise<Array>} fetchPage resolves to one page of items
 * @param {{ pageSize?: number, maxPages?: number }} [options] pageSize is at most the API's limit of 100
 * @returns {Promise<Array>} every item, in page order
 * @throws {Error} when maxPages pages are all full, instead of silently truncating
 */
export async function fetchAllPages(fetchPage, { pageSize = 100, maxPages = 50 } = {}) {
  const items = [];
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    const page = await fetchPage({ limit: pageSize, offset: pageNumber * pageSize });
    items.push(...page);
    if (page.length < pageSize) return items;
  }
  throw new Error('The collection has more than ' + pageSize * maxPages + ' items');
}

export default fetchAllPages;
