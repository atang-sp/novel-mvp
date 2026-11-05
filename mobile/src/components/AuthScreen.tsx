import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { beginForum, completeForum, bindForum, cancelForum, returnUrl } from '../lib/forum-auth';
import { supabase, serviceConfigured } from '../lib/supabase';
import { authErrorKey } from '../lib/auth-error';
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
  const [binding, setBinding] = useState(false);
  const params = useLocalSearchParams<{ code?: string; state?: string; error?: string }>();
  const handled = useRef('');
  useEffect(() => {
    if (params.error) { setMessage(t('forumExpired')); return; }
    if (!params.code || !params.state || handled.current === params.code) return;
    handled.current = params.code;
    setBusy(true); setMessage('');
    const target = new URL(returnUrl);
    target.searchParams.set('code', params.code); target.searchParams.set('state', params.state);
    void completeForum(target.toString()).then(result => {
      if (result.bindingRequired) { setBinding(true); setMessage(t('forumBindingRequired')); }
    }).catch(error => setMessage(t(forumError(error)))).finally(() => setBusy(false));
  }, [params.code, params.state, params.error, t]);
  function forumError(error: unknown) {
    const key = error instanceof Error ? error.message : '';
    if (key === 'forumCancelled' || key === 'forumExpired' || key === 'forumMismatch' || key === 'notConfigured' || key === 'authRateLimit' || key === 'authFailed') return key;
    return 'networkError';
  }
  async function forum() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage('');
    try {
      const target = new URL(await beginForum());
      router.replace({ pathname: '/(auth)/forum-return', params: { code: target.searchParams.get('code') || '', state: target.searchParams.get('state') || '' } });
    } catch (error) { setMessage(t(forumError(error))); }
    finally { lock.current = false; setBusy(false); }
  }
  async function submit() {
    if (lock.current) return;
    if (!email.trim() || !password || (register && !binding && (!invite.trim() || password.length < 8))) { setMessage(t('required')); return; }
    lock.current = true; setBusy(true); setMessage('');
    try {
      if (binding) { await bindForum(email, password); setPassword(''); return; }
      const result = register
        ? await supabase.auth.signUp({ email: email.trim(), password, options: { data: { invite_code: invite.trim() } } })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) { setMessage(t(authErrorKey(result.error))); return; }
      if (register && !result.data.session) setMessage(t('confirmEmail'));
    } catch (error) { setMessage(t(binding && error instanceof Error && ['forumExpired', 'forumMismatch', 'networkError'].includes(error.message) ? forumError(error) : authErrorKey(error instanceof Error ? error : {}))); }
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
    {register && !binding && <Field label={t('invite')} value={invite} onChangeText={setInvite} autoCapitalize="none" editable={!busy} />}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>}
    <Button title={t(busy ? 'busy' : binding ? 'forumBindConfirm' : register ? 'register' : 'login')} onPress={() => { void submit(); }} disabled={busy || !serviceConfigured} />
    {binding ? <Button title={t('cancel')} secondary disabled={busy} onPress={() => { void cancelForum().then(() => { setBinding(false); setPassword(''); router.replace('/(auth)/login'); }); }} /> : <Button title={t('forumLogin')} secondary disabled={busy || !serviceConfigured} onPress={() => { void forum(); }} />}
    <Link href={register ? '/(auth)/login' : '/(auth)/register'} style={styles.text}>{t(register ? 'toLogin' : 'toRegister')}</Link>
  </Page>;
}
