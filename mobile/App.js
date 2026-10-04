import { StatusBar } from 'expo-status-bar';
import { Text, View } from 'react-native';
import { supabase } from './src/lib/supabase';
import { useState, useEffect } from 'react';

function App() {
  const [session, setSession] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
    });

    supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });
  }, []);

  return (
    <View className="flex-1 items-center justify-center bg-gray-900">
      <Text className="text-2xl font-bold text-white mb-4">
        小说 MVP - 移动版
      </Text>
      <Text className="text-gray-400 mb-8 px-8 text-center leading-6">
        {session 
          ? `已登录: ${session.user.email}` 
          : "NativeWind 和 Supabase Client 已经就绪！等待登录界面搭建..."}
      </Text>
      <StatusBar style="light" />
    </View>
  );
}

export default App;
