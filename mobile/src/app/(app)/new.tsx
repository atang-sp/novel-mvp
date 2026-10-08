import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { serviceConfig } from '../../lib/supabase';
import { api, errorKey } from '../../lib/api';
import { useAuth } from '../../providers/AuthProvider';
import { useLocale } from '../../providers/LocaleProvider';
import { Page, Field, Button, Loading, styles } from '../../components/ui';

type Option = { id: string; label: string };
type Presets = { pairings: Option[]; styles: Option[]; elements: Option[]; tags: { id: string; label: string; multiSelect?: boolean; options: Option[] }[] };
type Creation = { storyId: string; language: string; creationMode: 'quick' | 'advanced' | 'tag'; adult_terms: string; title: string; premise: string; characterCards: string; opening: string; pairingId: string; styleId: string; elementIds: string[]; tagIds: string[]; notes: string; storyLength: string };

export default function NewStoryScreen() {
  const { locale, t } = useLocale();
  const { session } = useAuth();
  const [presets, setPresets] = useState<Presets | null>(null);
  const [mode, setMode] = useState<'quick' | 'advanced' | 'tag'>('tag');
  const [pairing, setPairing] = useState('');
  const [style, setStyle] = useState('');
  const [elements, setElements] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [premise, setPremise] = useState('');
  const [characters, setCharacters] = useState('');
  const [opening, setOpening] = useState('');
  const [notes, setNotes] = useState('');
  const [short, setShort] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Creation | null>(null);
  const lock = useRef(false);
  const key = `yaoge:create:${serviceConfig?.apiUrl}:${serviceConfig?.supabaseUrl}:${session?.user.id}`;
  useEffect(() => {
    let active = true;
    void api<Presets>(`/api/story-presets?locale=${locale}`).then(value => {
      if (!active) return;
      setPresets(value); setPairing(value.pairings[0]?.id || ''); setStyle(value.styles[0]?.id || '');
    }).catch(error => { if (active) setError(t(errorKey(error))); });
    void AsyncStorage.getItem(key).then(value => { if (active && value) setPending(JSON.parse(value)); }).catch(() => { if (active) setError(t('storageError')); });
    return () => { active = false; };
  }, [locale, key, t]);
  async function submit() {
    if (lock.current) return;
    if (!pending && !terms) { setError(t('termsRequired')); return; }
    if (!pending && mode === 'advanced' && (!title.trim() || !premise.trim())) { setError(t('required')); return; }
    lock.current = true; setBusy(true); setError('');
    const body: Creation = pending || { storyId: randomUUID(), language: locale, creationMode: mode, adult_terms: '2026-09-21', title, premise, characterCards: characters, opening, pairingId: pairing, styleId: style, elementIds: elements, tagIds: tags, notes, storyLength: short ? 'short' : 'long' };
    try {
      await AsyncStorage.setItem(key, JSON.stringify(body)); setPending(body);
      const result = await api<{ id: string }>('/api/stories', { body });
      await AsyncStorage.removeItem(key); setPending(null);
      router.replace({ pathname: '/(app)/read', params: { id: result.id } });
    } catch (error) { setError(t(errorKey(error))); }
    finally { lock.current = false; setBusy(false); }
  }
  const options = (label: string, values: Option[], selected: string[], toggle: (id: string) => void) => <View style={styles.card}><Text style={styles.text}>{label}</Text>{values.map(option => <Button key={option.id} title={option.label} secondary={!selected.includes(option.id)} onPress={() => toggle(option.id)} disabled={busy || !!pending} />)}</View>;
  return <Page>
    <Text style={styles.title}>{t('create')}</Text>
    {pending ? <View style={styles.card}><Text style={styles.text}>{pending.title || t('create')}</Text><Text style={styles.muted}>{pending.notes || pending.premise}</Text></View> : <>
      <View style={styles.row}><Button title={t('tag')} secondary={mode !== 'tag'} onPress={() => setMode('tag')} /><Button title={t('quick')} secondary={mode !== 'quick'} onPress={() => setMode('quick')} /><Button title={t('advanced')} secondary={mode !== 'advanced'} onPress={() => setMode('advanced')} /></View>
      <Field label={t('title')} value={title} onChangeText={setTitle} maxLength={200} editable={!busy} />
      {mode !== 'advanced' ? presets ? <>
        {mode === 'quick' ? <>
        {options(t('pairings'), presets.pairings, [pairing], setPairing)}
        {options(t('styles'), presets.styles, [style], setStyle)}
        {options(t('elements'), presets.elements, elements, id => setElements(values => values.includes(id) ? values.filter(item => item !== id) : [...values, id]))}
        </> : presets.tags.map(category => <View key={category.id}>{options(category.label, category.options, tags, id => setTags(previous => category.multiSelect ? previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id] : [...previous.filter(item => !category.options.some(option => option.id === item)), id]))}</View>)}
        <Field label={t('notes')} value={notes} onChangeText={setNotes} maxLength={4000} multiline editable={!busy} />
      </> : <Loading /> : <>
        <Field label={t('premise')} value={premise} onChangeText={setPremise} multiline maxLength={30000} editable={!busy} />
        <Field label={t('characters')} value={characters} onChangeText={setCharacters} multiline maxLength={5000} editable={!busy} />
        <Field label={t('opening')} value={opening} onChangeText={setOpening} multiline maxLength={4000} editable={!busy} />
      </>}
      <View style={styles.row}><Button title={t('longStory')} secondary={short} onPress={() => setShort(false)} /><Button title={t('shortStory')} secondary={!short} onPress={() => setShort(true)} /></View>
      <Button title={`${terms ? '✓ ' : ''}${t('terms')}`} secondary={!terms} onPress={() => setTerms(!terms)} disabled={busy} />
    </>}
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
    <Button title={t(busy ? 'busy' : pending ? 'retryCreate' : 'create')} onPress={() => { void submit(); }} disabled={busy || (!pending && mode !== 'advanced' && !presets)} />
  </Page>;
}
