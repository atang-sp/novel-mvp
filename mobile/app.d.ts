/// <reference types="nativewind/types" />

// Expo replaces these public constants at bundle time; no Node runtime is needed.
declare const process: { env: { EXPO_PUBLIC_API_URL?: string; EXPO_PUBLIC_SUPABASE_URL?: string; EXPO_PUBLIC_SUPABASE_ANON_KEY?: string } };
