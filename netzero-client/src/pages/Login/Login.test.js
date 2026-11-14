import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import Login from './Login';
import { safeReturnTarget } from './returnTarget';

jest.mock('../../components/auth/LoginModal', () => ({ LoginModal: ({ onSuccess }) =>
  <button onClick={() => onSuccess({ id: 7 })}>Sign in fixture</button> }));
test('a direct login returns to the exact approved product', () => {
  render(<MemoryRouter initialEntries={['/login?return=%2Fmarket%2F41']}><Routes>
    <Route path="/login" element={<Login />} />
    <Route path="/market/:productId" element={<span>Selected product</span>} />
  </Routes></MemoryRouter>);
  fireEvent.click(screen.getByText('Sign in fixture'));
  expect(screen.getByText('Selected product').textContent).toBe('Selected product');
});
test('standalone return targets cannot navigate to another site or arbitrary path', () => {
  for (const value of ['https://foreign.invalid', '//foreign.invalid', '/market/0', '/market/4?x=1', '/seller-dashboard']) {
    expect(safeReturnTarget(value)).toBeNull();
  }
  expect(safeReturnTarget('/market/41')).toBe('/market/41');
});
