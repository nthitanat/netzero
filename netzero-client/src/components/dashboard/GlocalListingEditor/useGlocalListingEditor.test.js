import { act, renderHook, waitFor } from '@testing-library/react';
import useGlocalListingEditor from './useGlocalListingEditor';
import { productsService } from '../../../api/products';

jest.mock('../../../api/products', () => ({
  productsService: { getGlocalListing: jest.fn(), saveGlocalListing: jest.fn() }
}));

const listing = (productId, titleEn) => ({
  productId, isPublished: false, isPinned: true, titleEn, descriptionEn: null, priceNoteEn: null, unitEn: null, materialsEn: null
});
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('ignores a listing loaded for a previous product', async () => {
  const slow = deferred();
  productsService.getGlocalListing.mockImplementation(id => (id === 9004 ? slow.promise : Promise.resolve(listing(9010, 'Second'))));

  const { result, rerender } = renderHook(({ productId }) => useGlocalListingEditor(productId), { initialProps: { productId: 9004 } });
  rerender({ productId: 9010 });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  await act(async () => slow.resolve(listing(9004, 'First')));

  expect(result.current.form.titleEn).toBe('Second');
});

test('does not save twice at once', async () => {
  productsService.getGlocalListing.mockResolvedValue(listing(9004, 'Pumpkin shoots'));
  const slow = deferred();
  productsService.saveGlocalListing.mockReturnValue(slow.promise);
  const { result } = renderHook(() => useGlocalListingEditor(9004));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  let first, second;
  act(() => { first = result.current.save(); });
  await act(async () => { second = await result.current.save(); });
  await act(async () => { slow.resolve(listing(9004, 'Pumpkin shoots')); await first; });

  expect(second).toBe(false);
  expect(await first).toBe(true);
  expect(productsService.saveGlocalListing).toHaveBeenCalledTimes(1);
  expect(result.current.saved).toBe(true);
});

test('shows the server message when saving is refused', async () => {
  productsService.getGlocalListing.mockResolvedValue(listing(9004, 'Pumpkin shoots'));
  productsService.saveGlocalListing.mockRejectedValue(new Error('Only community heads or admins can edit this listing'));
  const { result } = renderHook(() => useGlocalListingEditor(9004));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.save(); });

  expect(result.current.error).toBe('Only community heads or admins can edit this listing');
  expect(result.current.saved).toBe(false);
});

test('a non-admin save does not send isPinned', async () => {
  productsService.getGlocalListing.mockResolvedValue(listing(9004, 'Pumpkin shoots'));
  productsService.saveGlocalListing.mockResolvedValue(listing(9004, 'Pumpkin shoots'));
  const { result } = renderHook(() => useGlocalListingEditor(9004, { isAdmin: false }));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.save(); });

  const body = productsService.saveGlocalListing.mock.calls[0][1];
  expect(body).not.toHaveProperty('isPinned');
});

test('an admin save sends isPinned', async () => {
  productsService.getGlocalListing.mockResolvedValue(listing(9004, 'Pumpkin shoots'));
  productsService.saveGlocalListing.mockResolvedValue(listing(9004, 'Pumpkin shoots'));
  const { result } = renderHook(() => useGlocalListingEditor(9004, { isAdmin: true }));
  await waitFor(() => expect(result.current.status).toBe('ready'));

  await act(async () => { await result.current.save(); });

  expect(productsService.saveGlocalListing.mock.calls[0][1].isPinned).toBe(true);
});
