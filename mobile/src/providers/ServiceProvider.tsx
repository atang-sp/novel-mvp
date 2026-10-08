import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch } from 'expo/fetch';
import { initializeService, serviceConfig, type ServiceConfig } from '../lib/supabase';
import { useLocale } from './LocaleProvider';
import { Page, Field, Button, Languages, Loading, styles } from '../components/ui';

export function ServiceProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLocale();
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [origin, setOrigin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void (async () => {
      try {
        const stored = await AsyncStorage.getItem('yaoge:service');
        const config: ServiceConfig | null = stored ? JSON.parse(stored) : serviceConfig;
        if (config) { initializeService(config); setConfigured(true); }
      } catch { setConfigured(false); }
      finally { setLoading(false); }
    })();
  }, []);
  async function connect() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const url = new URL(origin.trim());
      if ((!__DEV__ && url.protocol !== 'https:') || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid origin');
      const response = await fetch(`${url.origin}/api/client-config`, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Unavailable');
      const value = await response.json();
      if (value.protocol !== 'yaoge-ui-message-v1' || typeof value.supabaseUrl !== 'string' || typeof value.supabaseAnonKey !== 'string') throw new Error('Incompatible service');
      const config: ServiceConfig = { apiUrl: url.origin, supabaseUrl: value.supabaseUrl, supabaseAnonKey: value.supabaseAnonKey };
      initializeService(config);
      await AsyncStorage.setItem('yaoge:service', JSON.stringify(config));
      setConfigured(true);
    } catch { setError(t('connectFailed')); }
    finally { setBusy(false); }
  }
  if (loading) return <Page><Loading /></Page>;
  if (configured) return <>{children}</>;
  return <Page><Text style={styles.title}>{t('brand')}</Text><Languages /><Text style={styles.text}>{t('connectDescription')}</Text>
    <Field label={t('serviceUrl')} value={origin} onChangeText={setOrigin} autoCapitalize="none" keyboardType="url" autoCorrect={false} editable={!busy} />
    {!!error && <Text style={styles.error}>{error}</Text>}
    <Button title={t(busy ? 'busy' : 'connect')} onPress={() => { void connect(); }} disabled={busy} />
  </Page>;
}
