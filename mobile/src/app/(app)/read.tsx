import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { useAuth } from '../../providers/AuthProvider';
import { useLocale } from '../../providers/LocaleProvider';
import { Reader } from '../../components/Reader';
import { Page, styles } from '../../components/ui';

export default function ReadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const { t, locale } = useLocale();
  if (!session || !id || !/^[0-9a-f-]{36}$/i.test(id)) return <Page><Text style={styles.error}>{t('networkError')}</Text></Page>;
  return <Reader key={`${session.user.id}:${id}:${locale}`} id={id} userId={session.user.id} />;
}
