import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import zh from '../../../messages/zh.json';
import tw from '../../../messages/zh-TW.json';
import en from '../../../messages/en.json';

export type Locale = 'zh' | 'zh-TW' | 'en';
type Key = keyof typeof zh.Mobile;
const catalogs = { zh: zh.Mobile, 'zh-TW': tw.Mobile, en: en.Mobile };
type Translator = (key: Key, values?: Record<string, string | number>) => string;
const Context = createContext<{ locale: Locale; setLocale: (locale: Locale) => void; t: Translator }>({ locale: 'zh', setLocale: () => {}, t: key => catalogs.zh[key] });

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, update] = useState<Locale>('zh');
  useEffect(() => { void AsyncStorage.getItem('yaoge:locale').then(value => {
    if (value === 'zh' || value === 'zh-TW' || value === 'en') update(value);
  }).catch(() => {}); }, []);
  const setLocale = (value: Locale) => { update(value); void AsyncStorage.setItem('yaoge:locale', value).catch(() => {}); };
  const t: Translator = useCallback((key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, typeof value === 'number' ? value.toLocaleString(locale) : value), catalogs[locale][key]), [locale]);
  return <Context.Provider value={{ locale, setLocale, t }}>{children}</Context.Provider>;
}

export const useLocale = () => useContext(Context);
