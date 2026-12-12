import { AuthContextValue, useAuth } from '../context/AuthContext';

export type UseFirebaseStatusState = AuthContextValue;

export function useFirebaseStatus(): UseFirebaseStatusState {
  return useAuth();
}
