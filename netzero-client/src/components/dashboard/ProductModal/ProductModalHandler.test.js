import ProductModalHandler from './ProductModalHandler';

jest.mock('../../../api', () => ({ productsService: {} }));

function submit(communityId) {
  const stateProductModal = {
    formData: {
      title: 'ยอดฟักทอง', description: 'ผักพื้นบ้าน', price: '40', category: 'fruit-vegetable', type: 'market',
      stock_quantity: '10', price_on_request: false, price_note_th: '', unit_th: '', materials_th: '', certifications: '', isRecommend: false, community_id: communityId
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


test('sends the new Thai product fields and splits certifications into lines', async () => {
  const stateProductModal = {
    formData: {
      title: 'ยอดฟักทอง', description: 'ผักพื้นบ้าน', price: '40', category: 'herb', type: 'market',
      stock_quantity: '10', price_on_request: false, price_note_th: ' ต่อกิโล ', unit_th: ' กิโลกรัม ',
      materials_th: ' ฟักทอง ', certifications: ' อย. \r\n\nGAP\n', isRecommend: false, community_id: ''
    },
    thumbnailFile: null, coverFile: null, additionalImages: [], error: null
  };
  const hookFunctions = { setFormField: jest.fn(), setError: jest.fn(), clearError: jest.fn() };
  const onSave = jest.fn().mockResolvedValue(undefined);
  await ProductModalHandler(stateProductModal, hookFunctions, onSave, jest.fn()).handleSubmit({ preventDefault() {} });
  const payload = onSave.mock.calls[0][0];
  expect(payload).toMatchObject({
    price: 40, price_on_request: false, price_note_th: 'ต่อกิโล', unit_th: 'กิโลกรัม',
    materials_th: 'ฟักทอง', certifications: ['อย.', 'GAP']
  });
  expect(payload).not.toHaveProperty('unit');
});

test('price on request skips the price check and sends price 0', async () => {
  const stateProductModal = {
    formData: {
      title: 'ยอดฟักทอง', description: 'ผักพื้นบ้าน', price: '', category: 'herb', type: 'market',
      stock_quantity: '10', price_on_request: true, price_note_th: '', unit_th: '', materials_th: '',
      certifications: '', isRecommend: false, community_id: ''
    },
    thumbnailFile: null, coverFile: null, additionalImages: [], error: null
  };
  const hookFunctions = { setFormField: jest.fn(), setError: jest.fn(), clearError: jest.fn() };
  const onSave = jest.fn().mockResolvedValue(undefined);
  await ProductModalHandler(stateProductModal, hookFunctions, onSave, jest.fn()).handleSubmit({ preventDefault() {} });
  expect(hookFunctions.setError).not.toHaveBeenCalled();
  expect(onSave.mock.calls[0][0]).toMatchObject({ price: 0, price_on_request: true, price_note_th: null });
});

test('choosing willing clears price on request and fixes the price at 0', () => {
  const stateProductModal = { formData: { type: 'market', price_on_request: true, price: '0' }, error: null };
  const hookFunctions = { setFormField: jest.fn(), setError: jest.fn(), clearError: jest.fn() };
  ProductModalHandler(stateProductModal, hookFunctions, jest.fn(), jest.fn()).handleInputChange('type', 'willing');
  expect(hookFunctions.setFormField).toHaveBeenCalledWith('price', '0');
  expect(hookFunctions.setFormField).toHaveBeenCalledWith('price_on_request', false);
  expect(hookFunctions.setFormField).toHaveBeenLastCalledWith('type', 'willing');
});

test('choosing market leaves price on request alone', () => {
  const stateProductModal = { formData: { type: 'willing', price_on_request: false, price: '0' }, error: null };
  const hookFunctions = { setFormField: jest.fn(), setError: jest.fn(), clearError: jest.fn() };
  ProductModalHandler(stateProductModal, hookFunctions, jest.fn(), jest.fn()).handleInputChange('type', 'market');
  expect(hookFunctions.setFormField).not.toHaveBeenCalledWith('price_on_request', expect.anything());
});

test('a willing product is never sent as price on request', async () => {
  const stateProductModal = {
    formData: {
      title: 'ยอดฟักทอง', description: 'ผักพื้นบ้าน', price: '0', category: 'herb', type: 'willing',
      stock_quantity: '10', price_on_request: true, price_note_th: '', unit_th: '', materials_th: '',
      certifications: '', isRecommend: false, community_id: ''
    },
    thumbnailFile: null, coverFile: null, additionalImages: [], error: null
  };
  const hookFunctions = { setFormField: jest.fn(), setError: jest.fn(), clearError: jest.fn() };
  const onSave = jest.fn().mockResolvedValue(undefined);
  await ProductModalHandler(stateProductModal, hookFunctions, onSave, jest.fn()).handleSubmit({ preventDefault() {} });
  expect(hookFunctions.setError).not.toHaveBeenCalled();
  expect(onSave.mock.calls[0][0]).toMatchObject({ type: 'willing', price: 0, price_on_request: false });
});
