import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, Pressable, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocale, type Locale } from '../providers/LocaleProvider';

export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#10121b' },
  body: { padding: 22, paddingBottom: 60, gap: 16 },
  title: { color: '#f4e8d5', fontSize: 28, fontWeight: '700' },
  text: { color: '#e5e3ed', fontSize: 16, lineHeight: 26 },
  muted: { color: '#a9a6b8', fontSize: 14, lineHeight: 22 },
  card: { backgroundColor: '#1b1e2d', borderRadius: 16, padding: 18, gap: 12 },
  input: { borderWidth: 1, borderColor: '#424257', borderRadius: 12, padding: 14, color: '#f4e8d5', backgroundColor: '#171a26', fontSize: 16, textAlignVertical: 'top' },
  button: { backgroundColor: '#7751bd', borderRadius: 12, padding: 15, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: '#303349' },
  disabled: { opacity: 0.45 },
  label: { color: '#fff', fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  error: { color: '#ffb7bd', fontSize: 15, lineHeight: 24 },
  prose: { color: '#e8dfcf', fontSize: 18, lineHeight: 32 },
});

export function Page({ children }: { children: React.ReactNode }) {
  return <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.page}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>{children}</ScrollView></SafeAreaView>;
}
export function Button({ title, onPress, disabled, secondary = false }: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} style={[styles.button, secondary && styles.secondary, disabled && styles.disabled]}><Text style={styles.label}>{title}</Text></Pressable>;
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return <View style={{ gap: 8 }}><Text style={styles.muted}>{label}</Text><TextInput {...props} accessibilityLabel={label} placeholderTextColor="#a9a6b8" style={[styles.input, props.style]} /></View>;
}
export function Languages() {
  const { locale, setLocale } = useLocale();
  return <View style={styles.row}>{(['zh', 'zh-TW', 'en'] as Locale[]).map(item => <Button key={item} title={{ zh: '简体中文', 'zh-TW': '繁體中文', en: 'English' }[item]} secondary={locale !== item} onPress={() => setLocale(item)} />)}</View>;
}
export function Loading() { return <ActivityIndicator size="large" color="#b79be3" />; }
