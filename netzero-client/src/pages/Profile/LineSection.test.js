import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LineSection from './LineSection';
import Profile from './Profile';
import axiosInstance from '../../api/client';

jest.mock('../../api/client', () => {
  const instance = { get: jest.fn(), post: jest.fn() };
  return { __esModule: true, default: instance, axiosInstance: instance };
});
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 5, email: 'me@example.test', role: 'buyer', isActive: true },
    isAuthenticated: true,
    isLoading: false,
    getDisplayName: () => 'Me',
    getUserInitials: () => 'M',
    refreshUser: jest.fn().mockResolvedValue()
  })
}));
jest.mock('../../components/common', () => ({ FloatingNavBar: () => null, OrganicDecoration: () => null }));
jest.mock('../../components/auth', () => ({ UserModal: () => null }));

const linked = { isLinked: true, linkedAt: '2026-12-01T10:00:00.000Z', maskedAccount: 'm***@example.test', undoOffer: null };
const unlinked = { isLinked: false, linkedAt: null, maskedAccount: null, undoOffer: null };
const ok = data => ({ data: { data } });
const failure = (status, code, message) => Object.assign(new Error('Request failed (' + status + ')'), {
  response: { status, data: { code, message } }
});

beforeEach(() => {
  axiosInstance.get.mockReset();
  axiosInstance.post.mockReset();
});

test('unlink asks for the password and sends it', async () => {
  axiosInstance.get.mockResolvedValueOnce(ok(linked)).mockResolvedValueOnce(ok(unlinked));
  axiosInstance.post.mockResolvedValue(ok({ unlinked: true }));
  render(<LineSection />);
  expect(await screen.findByText(/LINE is connected/i)).toBeTruthy();
  expect(screen.getByText(/December 1, 2026/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unlink LINE' }));
  const field = screen.getByLabelText('Password');
  expect(field.type).toBe('password');
  fireEvent.change(field, { target: { value: 'correct horse' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm unlink' }));
  await waitFor(() => expect(axiosInstance.post).toHaveBeenCalledWith('/api/v1/auth/line/unlink', { password: 'correct horse' }));
  await waitFor(() => expect(screen.queryByText(/LINE is connected/i)).toBeNull());
  expect(axiosInstance.get).toHaveBeenCalledTimes(2);
  expect(screen.queryByLabelText('Password')).toBeNull();
});

test('wrong password shows the server message and clears the password', async () => {
  axiosInstance.get.mockResolvedValue(ok(linked));
  axiosInstance.post.mockRejectedValue(failure(400, 'INVALID_PROOF', 'The password is not correct'));
  render(<LineSection />);
  fireEvent.click(await screen.findByRole('button', { name: 'Unlink LINE' }));
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm unlink' }));
  expect((await screen.findByRole('alert')).textContent).toBe('The password is not correct');
  expect(screen.getByLabelText('Password').value).toBe('');
  expect(screen.getByText(/LINE is connected/i)).toBeTruthy();
});

test('no section without a link', async () => {
  axiosInstance.get.mockResolvedValue(ok(unlinked));
  const { container } = render(<LineSection />);
  await waitFor(() => expect(axiosInstance.get).toHaveBeenCalledWith('/api/v1/auth/line/link'));
  await Promise.resolve();
  expect(container.innerHTML).toBe('');
});

test('a 429 shows the message and is not retried', async () => {
  jest.useFakeTimers();
  try {
    axiosInstance.get.mockResolvedValue(ok(linked));
    axiosInstance.post.mockRejectedValue(failure(429, 'RATE_LIMITED', 'Too many attempts. Try again later.'));
    render(<LineSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink LINE' }));
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm unlink' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Too many attempts. Try again later.');
    jest.advanceTimersByTime(120000);
    await Promise.resolve();
    expect(axiosInstance.post).toHaveBeenCalledTimes(1);
    expect(axiosInstance.get).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

const renderProfile = path => render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/profile" element={<Profile />} />
  <Route path="/profile/:userId" element={<Profile />} />
</Routes></MemoryRouter>);

test('the owner sees the LINE section on their own profile', async () => {
  axiosInstance.get.mockResolvedValue(ok(linked));
  renderProfile('/profile');
  expect(await screen.findByText(/LINE is connected/i)).toBeTruthy();
});

test('the LINE section is not shown, or even requested, on someone else\'s profile', async () => {
  axiosInstance.get.mockResolvedValue(ok(linked));
  renderProfile('/profile/99');
  await screen.findByText('Profile Error');
  expect(screen.queryByText(/LINE is connected/i)).toBeNull();
  expect(axiosInstance.get).not.toHaveBeenCalled();
});
