import { useLiffDeps } from './liffDeps';

// Closes the page and returns to the chat. Null outside LINE, where there is nothing to return to,
// and while the SDK has not started.
export default function useBackToLine() {
  const { sdk } = useLiffDeps();
  try {
    return sdk.isInClient() ? () => sdk.close() : null;
  } catch {
    return null;
  }
}
