import 'react-native-url-polyfill/auto';
import { isPublicSupabaseKey } from '../../../src/lib/client-config';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type ServiceConfig = { apiUrl: string; supabaseUrl: string; supabaseAnonKey: string };
export let serviceConfig: ServiceConfig | null = process.env.EXPO_PUBLIC_API_URL && process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ? { apiUrl: process.env.EXPO_PUBLIC_API_URL, supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL, supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY } : null;

// Credentials stay in OS-protected storage on native devices.
const ExpoSecureStoreAdapter = {
  getItem: (key: string) => {
    if (Platform.OS === 'web') {
        return AsyncStorage.getItem(key);
    }
    return SecureStore.getItemAsync(key);
  },
  setItem: (key: string, value: string) => {
    if (Platform.OS === 'web') {
        return AsyncStorage.setItem(key, value);
    }
    return SecureStore.setItemAsync(key, value);
  },
  removeItem: (key: string) => {
    if (Platform.OS === 'web') {
        return AsyncStorage.removeItem(key);
    }
    return SecureStore.deleteItemAsync(key);
  },
};

export let serviceConfigured = !!serviceConfig;
function makeClient(config: ServiceConfig | null) {
  return createClient(config?.supabaseUrl || 'https://unconfigured.invalid', config?.supabaseAnonKey || 'unconfigured', {
    auth: { storage: ExpoSecureStoreAdapter, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
  });
}
export let supabase = makeClient(serviceConfig);
export function initializeService(config: ServiceConfig) {
  const api = new URL(config.apiUrl);
  const auth = new URL(config.supabaseUrl);
  if ((!__DEV__ && (api.protocol !== 'https:' || auth.protocol !== 'https:')) || !['http:', 'https:'].includes(api.protocol) || !['http:', 'https:'].includes(auth.protocol) || api.username || api.password || api.pathname !== '/' || api.search || api.hash || auth.username || auth.password || !config.supabaseAnonKey) throw new Error('Invalid service configuration');
  if (!isPublicSupabaseKey(config.supabaseAnonKey)) throw new Error('Only public keys may be used');
  if (serviceConfig?.apiUrl === config.apiUrl && serviceConfig.supabaseUrl === config.supabaseUrl && serviceConfig.supabaseAnonKey === config.supabaseAnonKey && serviceConfigured) return;
  supabase.auth.stopAutoRefresh();
  serviceConfig = config; supabase = makeClient(config); serviceConfigured = true;
}
