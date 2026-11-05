import { Redirect } from 'expo-router';
import { useAuth } from '../providers/AuthProvider';

export default function Index() {
  const { session, isLoading } = useAuth();

  if (isLoading) return null;

  if (session) {
    return <Redirect href="/(app)" />;
  } else {
    return <Redirect href="/(auth)/login" />;
  }
}
