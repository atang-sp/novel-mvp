import { Stack } from 'expo-router';
import { Text, Pressable } from 'react-native';
import { supabase } from '../../lib/supabase';
import { useLocale } from '../../providers/LocaleProvider';
import { styles } from '../../components/ui';

export default function AppLayout() {
  const { t } = useLocale();
  return <Stack screenOptions={{ headerStyle: { backgroundColor: '#10121b' }, headerTintColor: '#f4e8d5',
    headerRight: () => <Pressable accessibilityRole="button" onPress={() => { void supabase.auth.signOut({ scope: 'local' }); }}><Text style={styles.muted}>{t('logout')}</Text></Pressable>,
  }}>
    <Stack.Screen name="index" options={{ title: t('library') }} />
    <Stack.Screen name="new" options={{ title: t('create') }} />
    <Stack.Screen name="read" options={{ title: t('read') }} />
  </Stack>;
}
