import { serviceConfig } from './supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import type { DraftVersion } from '../../../src/lib/draft-sync';

export type Attempt = { id: string; instruction: string; length: 'initial' | 'standard' | 'short'; base: string; complete: boolean };
export type Draft = DraftVersion & { attempt?: Attempt };
export const draftKey = (userId: string, storyId: string) => `yaoge:${serviceConfig?.apiUrl}:${serviceConfig?.supabaseUrl}:${userId}:${storyId}`;
export const newDraft = (sequence: number, deviceId: string, prompt: string): Draft => ({ id: randomUUID(), sequence, deviceId, prompt, content: '', cloudRevision: 0, localDirty: true });

// A single ordered writer prevents a slow earlier write from replacing newer text.
export function draftStorage(key: string) {
  let pending = Promise.resolve();
  const write = (suffix: string, value: unknown) => {
    const snapshot = JSON.stringify(value);
    const task = pending.catch(() => {}).then(() => AsyncStorage.setItem(key + suffix, snapshot));
    pending = task;
    return task.catch(() => { throw new Error('LOCAL_STORAGE_FAILED'); });
  };
  return {
    async load(): Promise<Draft | null> {
      await pending;
      const value = await AsyncStorage.getItem(key);
      return value ? JSON.parse(value) : null;
    },
    save: (draft: Draft | null) => write('', draft),
    async archive(draft: Draft) {
      const value = await AsyncStorage.getItem(key + ':versions');
      const versions: Draft[] = value ? JSON.parse(value) : [];
      if (!versions.some(item => item.id === draft.id && item.content === draft.content && item.prompt === draft.prompt)) versions.push(draft);
      await write(':versions', versions);
    },
    async versions(): Promise<Draft[]> {
      await pending;
      const value = await AsyncStorage.getItem(key + ':versions');
      return value ? JSON.parse(value) : [];
    },
  };
}
