import ProductModalHandler from './ProductModalHandler';

jest.mock('../../../api', () => ({ productsService: {} }));

function submit(communityId) {
  const stateProductModal = {
    formData: {
      title: 'ยอดฟักทอง', description: 'ผักพื้นบ้าน', price: '40', category: 'ผักผลไม้', type: 'market',
      stock_quantity: '10', unit: '', isRecommend: false, community_id: communityId
    },
    thumbnailFile: null, coverFile: null, additionalImages: [], error: null
  };
  const hookFunctions = { setFormField: jest.fn(), setError: jest.fn(), clearError: jest.fn() };
  const onSave = jest.fn().mockResolvedValue(undefined);
  const handlers = ProductModalHandler(stateProductModal, hookFunctions, onSave, jest.fn());
  return handlers.handleSubmit({ preventDefault() {} }).then(() => {
    expect(hookFunctions.setError).not.toHaveBeenCalled();
    return onSave.mock.calls[0][0];
  });
}

test('sends no community when none is chosen', async () => {
  expect(await submit('')).toMatchObject({ community_id: null });
});

test('sends the chosen community as a number', async () => {
  expect(await submit('4')).toMatchObject({ community_id: 4 });
});
