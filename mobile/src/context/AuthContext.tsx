import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

import { loginUser, registerUser, type UserProfile } from '@/lib/api';

const STORAGE_KEY = 'aquawatch_user_v1';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  signIn: (phone: string, pin: string) => Promise<void>;
  signUp: (phone: string, name: string, pin: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          setUser(JSON.parse(raw) as UserProfile);
        }
      } catch {
        // ignore corrupted storage
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const signIn = useCallback(async (phone: string, pin: string) => {
    const loggedIn = await loginUser({ phone, pin });
    setUser(loggedIn);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(loggedIn));
  }, []);

  const signUp = useCallback(async (phone: string, name: string, pin: string) => {
    const created = await registerUser({ phone, name, pin });
    setUser(created);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(created));
  }, []);

  const signOut = useCallback(async () => {
    setUser(null);
    await AsyncStorage.removeItem(STORAGE_KEY);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
