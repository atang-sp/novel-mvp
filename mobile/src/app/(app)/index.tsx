import React, { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { api, errorKey } from '../../lib/api';
import { useAuth } from '../../providers/AuthProvider';
import { useLocale } from '../../providers/LocaleProvider';
import { Page, Button, Languages, Loading, styles } from '../../components/ui';

type Story = { id: string; title: string; updated_at: string };
type Library = { stories: Story[]; credits: number | null; nextOffset: number | null };
export default function LibraryScreen() {
  const { t, locale } = useLocale();
  const { session } = useAuth();
  const [library, setLibrary] = useState<Library>({ stories: [], credits: null, nextOffset: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const refresh = useCallback(async (offset = 0) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const value = await api<Library>(`/api/stories?offset=${offset}`);
      setLibrary(previous => ({ ...value, stories: offset ? [...previous.stories, ...value.stories.filter(item => !previous.stories.some(prior => prior.id === item.id))] : value.stories }));
    } catch (error) { setError(t(errorKey(error))); }
    finally { lock.current = false; setBusy(false); }
  }, [t]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  return <Page>
    <Text style={styles.title}>{t('brand')}</Text>
    <Languages />
    {!!session?.user.email && <Text style={styles.muted}>{t('email')}: {session.user.email}</Text>}
    <Text style={styles.text}>{library.credits === null ? t('unknownCredits') : t('credits', { count: library.credits })}</Text>
    <Button title={t('create')} onPress={() => router.push('/(app)/new')} />
    <Button title={t('refresh')} onPress={() => { void refresh(); }} disabled={busy} secondary />
    {!!error && <Text style={styles.error}>{error}</Text>}
    {busy && <Loading />}
    {!busy && !library.stories.length && !error && <Text style={styles.muted}>{t('empty')}</Text>}
    {library.stories.map(story => <View key={story.id} style={styles.card}>
      <Text style={styles.text}>{story.title}</Text>
      <Text style={styles.muted}>{new Date(story.updated_at).toLocaleString(locale)}</Text>
      <Button title={t('read')} onPress={() => router.push({ pathname: '/(app)/read', params: { id: story.id } })} secondary />
    </View>)}
    {library.nextOffset !== null && <Button title={t('more')} onPress={() => { void refresh(library.nextOffset!); }} disabled={busy} secondary />}
  </Page>;
}
