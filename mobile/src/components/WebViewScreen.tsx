import React, { useCallback, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import type { WebViewErrorEvent, WebViewHttpErrorEvent, WebViewProgressEvent } from 'react-native-webview/lib/WebViewTypes';
import { useFocusEffect } from 'expo-router';

const TARGET_ORIGIN =
  process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ||
  'https://novel-mvp.vercel.app';
const FORUM_ORIGIN = process.env.EXPO_PUBLIC_FORUM_URL || 'https://atang-sp.run.place';

export default function WebViewScreen() {
  const webViewRef = useRef<WebView>(null);
  const canGoBackRef = useRef(false);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Android hardware back button: WebView goBack or exit
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const handler = BackHandler.addEventListener('hardwareBackPress', () => {
        if (canGoBackRef.current && webViewRef.current) {
          webViewRef.current.goBack();
          return true;
        }
        return false; // let system handle (exit app)
      });
      return () => handler.remove();
    }, []),
  );

  function onNavigationStateChange(nav: WebViewNavigation) {
    canGoBackRef.current = nav.canGoBack;
  }

  function onLoadProgress(e: WebViewProgressEvent) {
    const { progress } = e.nativeEvent;
    Animated.timing(progressAnim, {
      toValue: progress,
      duration: 150,
      useNativeDriver: false,
    }).start();
    if (progress >= 1) {
      setTimeout(() => {
        setLoading(false);
        progressAnim.setValue(0);
      }, 300);
    } else {
      setLoading(true);
    }
  }

  function onError(e: WebViewErrorEvent) {
    const { description } = e.nativeEvent;
    setError(description || 'Failed to load page');
  }

  function onHttpError(e: WebViewHttpErrorEvent) {
    const { statusCode, url } = e.nativeEvent;
    if (statusCode < 500) return;
    // Ignore API/background requests and third-party assets so in-page error handling works without wiping active drafts.
    try {
      const parsed = new URL(url);
      const isAppOrigin = parsed.origin === new URL(TARGET_ORIGIN).origin || parsed.origin === new URL(FORUM_ORIGIN).origin;
      if (!isAppOrigin || parsed.pathname.startsWith('/api/') || parsed.pathname.startsWith('/_next/')) {
        return;
      }
    } catch {
      return;
    }
    setError(`Server error (${statusCode})`);
  }

  function onShouldStartLoadWithRequest(request: { url: string }) {
    const { url } = request;
    // Keep forum authentication in the same cookie store as the app.
    try {
      const origin = new URL(url).origin;
      if (origin === new URL(TARGET_ORIGIN).origin || origin === new URL(FORUM_ORIGIN).origin) return true;
    } catch {
      // Handle internal and external URLs below.
    }
    // Allow about:blank and data URIs used internally
    if (url.startsWith('about:') || url.startsWith('data:')) return true;
    // Open external links in system browser
    void Linking.openURL(url);
    return false;
  }

  function retry() {
    setError(null);
    setLoading(true);
    // Clearing the error remounts the WebView with its original source.
    canGoBackRef.current = false;
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom', 'left', 'right']}>
      {/* Progress bar */}
      {loading && (
        <Animated.View
          style={[
            styles.progressBar,
            {
              width: progressAnim.interpolate({
                inputRange: [0, 1],
                outputRange: ['0%', '100%'],
              }),
            },
          ]}
        />
      )}

      {/* Error overlay */}
      {error ? (
        <View style={styles.errorContainer}>
          <Text style={styles.errorIcon}>⚠</Text>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable style={styles.retryButton} onPress={retry}>
            <Text style={styles.retryLabel}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <WebView
          ref={webViewRef}
          source={{ uri: TARGET_ORIGIN }}
          style={styles.webview}
          onNavigationStateChange={onNavigationStateChange}
          onLoadProgress={onLoadProgress}
          onError={onError}
          onHttpError={onHttpError}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          javaScriptEnabled
          allowsBackForwardNavigationGestures
          startInLoadingState={false}
          originWhitelist={['https://*', 'http://*']}
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          mixedContentMode="compatibility"
          textZoom={100}
          setSupportMultipleWindows={false}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#10121b',
  },
  webview: {
    flex: 1,
    backgroundColor: '#10121b',
  },
  progressBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: 2,
    backgroundColor: '#7751bd',
    zIndex: 10,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 16,
  },
  errorIcon: {
    fontSize: 48,
    color: '#a9a6b8',
  },
  errorText: {
    color: '#e5e3ed',
    fontSize: 16,
    textAlign: 'center',
    lineHeight: 24,
  },
  retryButton: {
    backgroundColor: '#7751bd',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 32,
    marginTop: 8,
  },
  retryLabel: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
});
