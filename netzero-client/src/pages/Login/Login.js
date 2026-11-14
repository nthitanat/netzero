import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LoginModal } from '../../components/auth/LoginModal';
import { safeReturnTarget } from './returnTarget';

export default function Login() {
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const destination = safeReturnTarget(query.get('return')) || '/market';
  const finish = () => navigate(destination, { replace: true });
  return <LoginModal isOpen onClose={finish} onSuccess={finish} returnTarget={destination} />;
}
