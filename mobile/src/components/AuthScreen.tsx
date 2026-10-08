import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Link } from 'expo-router';
import { supabase, serviceConfigured } from '../lib/supabase';
import { useLocale } from '../providers/LocaleProvider';
import { Page, Field, Button, Languages, styles } from './ui';

export function AuthScreen({ register }: { register: boolean }) {
  const { t } = useLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  async function submit() {
    if (lock.current) return;
    if (!email.trim() || !password || (register && (!invite.trim() || password.length < 8))) { setMessage(t('required')); return; }
    lock.current = true; setBusy(true); setMessage('');
    try {
      const result = register
        ? await supabase.auth.signUp({ email: email.trim(), password, options: { data: { invite_code: invite.trim() } } })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) { setMessage(t('networkError')); return; }
      if (register && !result.data.session) setMessage(t('confirmEmail'));
    } catch { setMessage(t('networkError')); }
    finally { lock.current = false; setBusy(false); }
  }
  return <Page>
    <View style={{ height: 40 }} />
    <Text style={styles.title}>{t('brand')}</Text>
    <Languages />
    <Text style={styles.text}>{t(register ? 'register' : 'login')}</Text>
    {!serviceConfigured && <Text style={styles.error}>{t('notConfigured')}</Text>}
    <Field label={t('email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" editable={!busy} />
    <Field label={t('password')} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete={register ? 'new-password' : 'current-password'} editable={!busy} />
    {register && <Field label={t('invite')} value={invite} onChangeText={setInvite} autoCapitalize="none" editable={!busy} />}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>}
    <Button title={t(busy ? 'busy' : register ? 'register' : 'login')} onPress={() => { void submit(); }} disabled={busy || !serviceConfigured} />
    <Link href={register ? '/(auth)/login' : '/(auth)/register'} style={styles.text}>{t(register ? 'toLogin' : 'toRegister')}</Link>
  </Page>;
}
