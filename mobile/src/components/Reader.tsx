import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, apiResponse, ApiError, errorKey } from '../lib/api';
import { chapterProtocol } from '../lib/chapter-protocol';
import { draftKey, draftStorage, newDraft, type Draft, type Attempt } from '../lib/drafts';
import { reconcileStoredDraft, cloudAsDraft, type CloudDraftVersion } from '../../../src/lib/draft-sync';
import { useLocale } from '../providers/LocaleProvider';
import { Page, Button, Field, Loading, styles } from './ui';

type Chapter = { id: string; sequence: number; title?: string; content: string };
type Meta = { story: { title: string; last_memory_sequence: number; settings: { language?: 'zh' | 'zh-TW' | 'en' } }; latest: Chapter | null; memory: { sequence: number; status: string } | null };
type Review = { needsRevision: boolean; reviewStatus: string; final_score: number; feedback: string; paragraphComments?: { paragraph: number; quote: string; reason?: string; detail?: string; suggestion?: string }[] };
type Sync = { success: boolean; revision: number; conflict: boolean; serverDraft?: CloudDraftVersion };

export function Reader({ id, userId }: { id: string; userId: string }) {
  const { t, locale } = useLocale();
  const storage = useMemo(() => draftStorage(draftKey(userId, id)), [userId, id]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [directory, setDirectory] = useState<Omit<Chapter, 'content'>[]>([]);
  const [more, setMore] = useState(true);
  const [draft, showDraft] = useState<Draft | null>(null);
  const current = useRef<Draft | null>(null);
  const device = useRef('');
  const [cloud, setCloud] = useState<CloudDraftVersion | null>(null);
  const [conflict, setConflict] = useState(false);
  const [versions, setVersions] = useState<Draft[] | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [length, setLength] = useState<Attempt['length']>('short');
  const [instruction, setInstruction] = useState(t('defaultInstruction'));

  const persist = useCallback(async (value: Draft | null) => {
    current.current = value;
    if (alive.current) showDraft(value);
    await storage.save(value);
  }, [storage]);
  const refreshMeta = useCallback(async (selectLatest = false) => {
    const value = await api<Meta>(`/api/stories/${id}`);
    if (!alive.current) return value;
    setMeta(value);
    if (selectLatest) setChapter(value.latest);
    return value;
  }, [id]);
  const reconcile = useCallback(async (local: Draft | null, remote: CloudDraftVersion | null) => {
    const result = reconcileStoredDraft(local, remote);
    const value: Draft | null = result.draft ? { ...result.draft, ...(local?.id === result.draft.id && local.attempt ? { attempt: local.attempt } : {}) } : null;
    setCloud(remote); setConflict(result.conflict);
    await persist(value);
    if (value) setInstruction(value.prompt || t('defaultInstruction'));
  }, [persist, t]);

  useEffect(() => {
    alive.current = true;
    void (async () => {
      try {
        const deviceKey = 'yaoge:device';
        device.current = await AsyncStorage.getItem(deviceKey) || randomUUID();
        await AsyncStorage.setItem(deviceKey, device.current);
        const local = await storage.load();
        if (!alive.current) return;
        current.current = local; showDraft(local);
        if (local) setInstruction(local.prompt || t('defaultInstruction'));
        const [metadata, remote] = await Promise.allSettled([
          refreshMeta(true), api<{ draft: CloudDraftVersion | null }>(`/api/stories/${id}/draft`),
        ]);
        if (!alive.current) return;
        if (metadata.status === 'rejected') throw metadata.reason;
        if (remote.status === 'rejected') throw remote.reason;
        const latest = metadata.value.latest;
        const committed = local || (remote.value.draft ? cloudAsDraft(remote.value.draft) : null);
        if (committed && latest && latest.id === committed.id && latest.content === committed.content.trim()) {
          await storage.archive(committed); await persist(null);
          if (remote.value.draft?.id === committed.id && remote.value.draft.revision === committed.cloudRevision) await api(`/api/stories/${id}/draft`, { method: 'DELETE', body: { id: committed.id, revision: remote.value.draft.revision } }).catch(() => {});
        } else await reconcile(local, remote.value.draft);
        if (!current.current && !latest) await persist(newDraft(1, device.current, t('defaultInstruction')));
        setReady(true);
      } catch (error) { if (alive.current) setError(t(errorKey(error))); }
    })();
    return () => { alive.current = false; abort.current?.abort(); };
  }, [id, storage, refreshMeta, reconcile, persist, t]);

  useFocusEffect(useCallback(() => {
    const refresh = () => {
      if (AppState.currentState === 'active' && !lock.current) void refreshMeta().catch(() => {});
    };
    const timer = setInterval(refresh, 5000);
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') abort.current?.abort();
      else refresh();
    });
    return () => { clearInterval(timer); listener.remove(); abort.current?.abort(); };
  }, [refreshMeta]));

  async function action(name: string, run: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(name); setError(''); setMessage('');
    try { await run(); }
    catch (error) { if (alive.current) setError(t(errorKey(error))); }
    finally { lock.current = false; if (alive.current) setBusy(''); }
  }

  async function syncDraft(expected?: CloudDraftVersion) {
    const sent = current.current;
    if (!sent) return;
    await storage.save(sent);
    try {
      const result = await api<Sync>(`/api/stories/${id}/draft`, { method: 'PUT', body: { ...sent, ...(expected ? { expectedCloudId: expected.id, expectedRevision: expected.revision } : {}) } });
      if (!result.success) throw new ApiError('DRAFT_UNAVAILABLE');
      if (current.current?.id === sent.id) await persist({ ...current.current, cloudRevision: result.revision, localDirty: current.current.content !== sent.content || current.current.prompt !== sent.prompt });
      setConflict(false); setCloud(null); setMessage(t('synced'));
    } catch (error) {
      if (error instanceof ApiError && error.payload.conflict) {
        setConflict(true); setCloud(error.payload.serverDraft as CloudDraftVersion || null);
        setError(t('conflict')); return;
      }
      throw error;
    }
  }

  async function generate(retry: boolean) {
    const initial = current.current;
    if (!initial || conflict || !meta || !ready) return;
    if (initial.sequence !== (meta.latest?.sequence || 0) + 1) throw new ApiError('CHAPTER_SEQUENCE_CONFLICT');
    if (meta.story.last_memory_sequence !== initial.sequence - 1) throw new ApiError('CONTINUITY_CONTEXT_PENDING');
    const prompt = instruction.trim();
    if (!prompt) { setError(t('required')); return; }
    const attempt: Attempt = retry && initial.attempt ? initial.attempt : { id: randomUUID(), instruction: prompt, length, base: initial.content, complete: false };
    if (!retry) await storage.archive(initial);
    await persist({ ...initial, prompt: attempt.instruction, attempt, localDirty: true });
    setReview(null); setMessage(t('generating'));
    const controller = new AbortController(); abort.current = controller;
    const timeout = setTimeout(() => controller.abort(), 75000);
    let streamText = '';
    let writeFailure: unknown;
    let writes = Promise.resolve();
    const protocol = chapterProtocol(delta => {
      streamText += delta;
      const text = attempt.base + streamText;
      if (text.length > 50000) { controller.abort(); throw new Error('STREAM_INTERRUPTED'); }
      const next = { ...current.current!, content: text, localDirty: true };
      current.current = next; if (alive.current) showDraft(next);
      writes = writes.then(() => storage.save(next)).catch(error => { writeFailure = error; controller.abort(); });
    });
    try {
      const response = await apiResponse('/api/generate', { body: { requestId: attempt.id, storyId: id, sequence: initial.sequence, instruction: attempt.instruction, length: attempt.length, ...(attempt.base ? { continuation: attempt.base } : {}) }, signal: controller.signal });
      if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) throw new Error('STREAM_INTERRUPTED');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          protocol.push(decoder.decode(chunk.value, { stream: true }));
        }
        protocol.push(decoder.decode()); protocol.finish();
      } finally { reader.releaseLock(); }
      await writes;
      if (writeFailure) throw writeFailure;
      await persist({ ...current.current!, attempt: { ...attempt, complete: true } });
      if (alive.current) setMessage(t('generated'));
    } catch (error) {
      controller.abort(); await writes;
      if (writeFailure) throw writeFailure;
      if (error instanceof ApiError) throw error;
      if (alive.current) { setMessage(''); setError(t('interrupted')); }
    } finally { clearTimeout(timeout); abort.current = null; }
  }

  async function evaluate() {
    const value = current.current;
    if (!value?.content.trim()) return;
    await storage.save(value);
    const result = await api<Review>('/api/evaluate', { body: { storyId: id, sequence: value.sequence, content: value.content, instruction: value.prompt, locale: meta?.story.settings.language || locale } });
    if (current.current?.content === value.content) {
      setReview(result); setMessage(t(result.reviewStatus === 'complete' && result.needsRevision === false ? 'reviewPassed' : 'reviewBlocked'));
    }
  }

  async function commit() {
    const value = current.current;
    if (!value) return;
    await storage.save(value);
    const { chapter: confirmed } = await api<{ chapter: Chapter }>(`/api/stories/${id}/commit`, { body: { segmentId: value.id, content: value.content, sequence: value.sequence, prompt: value.prompt } });
    if (confirmed.id !== value.id || confirmed.content !== value.content.trim() || confirmed.sequence !== value.sequence) throw new ApiError('SAVE_UNCONFIRMED');
    await storage.archive(value); await persist(null);
    setChapter(confirmed); setReview(null); setMessage(t('saved'));
    // Compare-delete cannot remove a draft revised by another client.
    if (value.cloudRevision > 0) await api(`/api/stories/${id}/draft`, { method: 'DELETE', body: { id: value.id, revision: value.cloudRevision } }).catch(() => {});
    await refreshMeta();
  }

  async function loadDirectory(reset = false) {
    const after = reset ? 0 : directory.at(-1)?.sequence || 0;
    const value = await api<{ chapters: Omit<Chapter, 'content'>[] }>(`/api/stories/${id}/chapters?directory=1&limit=50&after=${after}`);
    setDirectory(previous => reset ? value.chapters : [...previous, ...value.chapters]);
    setMore(value.chapters.length === 50);
  }
  const latestSequence = meta?.latest?.sequence || 0;
  const memoryPending = !!meta && meta.story.last_memory_sequence < latestSequence;
  const canWrite = ready && !!meta && !memoryPending && !conflict && draft?.sequence === latestSequence + 1;
  const validReview = review?.reviewStatus === 'complete' && review.needsRevision === false;
  return <Page>
    <Text style={styles.title}>{meta?.story.title || t('read')}</Text>
    <Button title={t('backLibrary')} onPress={() => router.replace('/(app)')} secondary />
    <Button title={t('refresh')} disabled={!!busy} onPress={() => { void action('refresh', async () => {
      const fresh = await refreshMeta(true);
      const { draft: remote } = await api<{ draft: CloudDraftVersion | null }>(`/api/stories/${id}/draft`);
      const local = current.current;
      if (local && fresh.latest?.id === local.id && fresh.latest.content === local.content.trim()) {
        await storage.archive(local); await persist(null); setReview(null); setMessage(t('saved'));
        if (remote?.id === local.id && remote.revision === local.cloudRevision) await api(`/api/stories/${id}/draft`, { method: 'DELETE', body: { id: local.id, revision: local.cloudRevision } }).catch(() => {});
      } else await reconcile(local, remote);
      setReady(true);
      if (!current.current && !fresh.latest) await persist(newDraft(1, device.current, t('defaultInstruction')));
    }); }} secondary />
    {!meta && !error && <Loading />}
    {meta && <Text style={styles.muted}>{t(memoryPending ? meta.memory?.status === 'failed' ? 'memoryFailed' : 'memoryPending' : 'memoryComplete')}</Text>}
    {meta?.memory?.status === 'failed' && <Button title={t('memoryRetry')} disabled={!!busy} onPress={() => { void action('memory', async () => {
      await api(`/api/stories/${id}/memory-retry`, { body: { sequence: meta.memory!.sequence } }); await refreshMeta();
    }); }} secondary />}
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.muted}>{message}</Text>}
    {!!busy && <Loading />}
    {chapter ? <View style={styles.card}><Text style={styles.text}>{chapter.title || t('chapter', { count: chapter.sequence })}</Text><Text selectable style={styles.prose}>{chapter.content}</Text></View> : <Text style={styles.muted}>{t('noChapters')}</Text>}
    <Button title={t('directory')} secondary disabled={!!busy} onPress={() => { void action('directory', () => loadDirectory(true)); }} />
    {directory.map(item => <Button key={item.id} title={item.title || t('chapter', { count: item.sequence })} secondary disabled={!!busy} onPress={() => { void action('read', async () => {
      const value = await api<{ chapters: Chapter[] }>(`/api/stories/${id}/chapters?after=${item.sequence - 1}&limit=1`); setChapter(value.chapters[0] || null);
    }); }} />)}
    {!!directory.length && more && <Button title={t('more')} disabled={!!busy} onPress={() => { void action('directory', () => loadDirectory()); }} secondary />}
    {conflict && <View style={styles.card}>
      <Text style={styles.error}>{t('conflict')}</Text>
      {cloud && <><Text style={styles.text}>{t('viewVersion')}</Text><Text selectable style={styles.prose}>{cloud.content}</Text></>}
      <Button title={t('currentVersion')} disabled={!!busy || !cloud} onPress={() => { void action('resolve', async () => { if (cloud) { await storage.archive(cloudAsDraft(cloud)); await syncDraft(cloud); } }); }} />
      <Button title={t('otherVersion')} disabled={!!busy || !cloud} secondary onPress={() => { void action('resolve', async () => {
        if (!cloud) return;
        if (current.current) await storage.archive(current.current);
        await persist(cloudAsDraft(cloud)); setInstruction(cloud.prompt); setConflict(false); setReview(null);
      }); }} />
    </View>}
    {draft && <View style={styles.card}>
      <Text style={styles.text}>{t('draft', { count: draft.sequence })}</Text>
      {draft.sequence <= latestSequence && <Button title={t('archivePastDraft')} disabled={!!busy} secondary onPress={() => { void action('archive', async () => {
        const value = current.current!; await storage.archive(value);
        if (value.cloudRevision > 0) await api(`/api/stories/${id}/draft`, { method: 'DELETE', body: { id: value.id, revision: value.cloudRevision } });
        await persist(null); setConflict(false); setReview(null);
      }); }} />}
      <Field label={t('editDraft')} value={draft.content} maxLength={50000} multiline style={{ minHeight: 180, lineHeight: 28 }} editable={!busy && !conflict} onChangeText={content => {
        setReview(null); setMessage(t('localSaved'));
        void persist({ ...current.current!, content, attempt: undefined, localDirty: true }).catch(error => setError(t(errorKey(error))));
      }} />
      <Field label={t('instruction')} value={instruction} multiline maxLength={4000} editable={!busy && !conflict} onChangeText={value => {
        setInstruction(value); setReview(null);
        void persist({ ...current.current!, prompt: value, attempt: undefined, localDirty: true }).catch(error => setError(t(errorKey(error))));
      }} />
      <View style={styles.row}>{(['short', 'standard', 'initial'] as const).map(item => <Button key={item} title={t(item)} disabled={!!busy} secondary={length !== item} onPress={() => setLength(item)} />)}</View>
      <Text style={styles.muted}>{t('newRequest')}</Text>
      <Button title={t(draft.content ? 'continue' : 'generate')} disabled={!!busy || !canWrite} onPress={() => { void action('generate', () => generate(false)); }} />
      {draft.attempt && !draft.attempt.complete && <Button title={t('retry')} disabled={!!busy || !canWrite} secondary onPress={() => { void action('generate', () => generate(true)); }} />}
      {busy === 'generate' && <Button title={t('stop')} onPress={() => abort.current?.abort()} secondary />}
      <Button title={t('sync')} disabled={!!busy || conflict || !ready} secondary onPress={() => { void action('sync', () => syncDraft()); }} />
      <Button title={t('review')} disabled={!!busy || !canWrite || draft.content.trim().length < 10} secondary onPress={() => { void action('review', evaluate); }} />
      {review && <View style={styles.card}><Text style={styles.text}>{t('score', { count: review.final_score })}</Text><Text style={styles.text}>{review.feedback}</Text>{review.paragraphComments?.map((comment, index) => <Text key={index} selectable style={styles.muted}>{comment.quote}{'\n'}{comment.reason || comment.detail || (comment as typeof comment & { issue?: string }).issue}{'\n'}{comment.suggestion}</Text>)}</View>}
      <Button title={t('save')} disabled={!!busy || !canWrite || !validReview} onPress={() => { void action('save', commit); }} />
    </View>}
    {!draft && ready && meta && !memoryPending && <Button title={t('next')} disabled={!!busy} onPress={() => { void action('next', async () => { await persist(newDraft(latestSequence + 1, device.current, t('defaultInstruction'))); setInstruction(t('defaultInstruction')); setReview(null); }); }} />}
    <Button title={t('archive')} disabled={!!busy} secondary onPress={() => { void action('versions', async () => setVersions(await storage.versions())); }} />
    {versions?.length === 0 && <Text style={styles.muted}>{t('noArchive')}</Text>}
    {versions?.map((version, index) => <View key={index} style={styles.card}><Text style={styles.text}>{t('draft', { count: version.sequence })}</Text><Text selectable style={styles.prose}>{version.content}</Text></View>)}
  </Page>;
}
