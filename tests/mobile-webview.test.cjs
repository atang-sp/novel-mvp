const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

function setup() {
  const state = []
  const refs = []
  let stateIndex = 0
  let refIndex = 0
  const opened = []
  let backHandler
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useRef: initial => refs[refIndex++] ||= { current: initial },
    useState: initial => {
      const index = stateIndex++
      if (!(index in state)) state[index] = initial
      return [state[index], value => { state[index] = value }]
    },
    useCallback: callback => callback,
  }
  const native = {
    Animated: { Value: class { interpolate() { return '0%' } setValue() {} }, View: 'AnimatedView', timing: () => ({ start() {} }) },
    BackHandler: { addEventListener: (_name, callback) => { backHandler = callback; return { remove() {} } } },
    Linking: { openURL: url => { opened.push(url) } },
    Platform: { OS: 'android' },
    Pressable: 'Pressable', StyleSheet: { create: styles => styles }, Text: 'Text', View: 'View',
  }
  const mocks = { react: { __esModule: true, default: React, ...React }, 'react-native': native,
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, 'react-native-webview': { WebView: 'WebView' },
    'expo-router': { useFocusEffect: callback => callback() } }
  const source = fs.readFileSync('mobile/src/components/WebViewScreen.tsx', 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, name => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`)
    return mocks[name]
  })
  const render = () => { stateIndex = 0; refIndex = 0; return module.exports.default() }
  const find = (node, type) => {
    if (!node || typeof node !== 'object') return null
    if (node.type === type) return node
    for (const child of node.children || []) { const match = find(child, type); if (match) return match }
    return null
  }
  return { render, find, opened, refs, back: () => backHandler() }
}

test('WebView keeps the app origin inside and opens other origins externally', () => {
  const app = setup()
  const webview = app.find(app.render(), 'WebView')
  assert.equal(webview.props.source.uri, 'https://novel-mvp.vercel.app')
  assert.equal(webview.props.onShouldStartLoadWithRequest({ url: 'https://novel-mvp.vercel.app/stories' }), true)
  assert.equal(webview.props.onShouldStartLoadWithRequest({ url: 'https://novel-mvp.vercel.app.attacker.example/' }), false)
  assert.deepEqual(app.opened, ['https://novel-mvp.vercel.app.attacker.example/'])
  assert.equal(webview.props.sharedCookiesEnabled, true)
})

test('network error offers retry and remounts the WebView; Android back follows history', () => {
  const app = setup()
  let webview = app.find(app.render(), 'WebView')
  let backCalls = 0
  app.refs[0].current = { goBack: () => { backCalls++ } }
  webview.props.onNavigationStateChange({ canGoBack: true })
  assert.equal(app.back(), true)
  assert.equal(backCalls, 1)
  webview.props.onError({ nativeEvent: { description: 'offline' } })
  let tree = app.render()
  assert.equal(app.find(tree, 'WebView'), null)
  const retry = app.find(tree, 'Pressable')
  assert.ok(retry)
  retry.props.onPress()
  tree = app.render()
  webview = app.find(tree, 'WebView')
  assert.equal(webview.props.source.uri, 'https://novel-mvp.vercel.app')
  assert.equal(app.back(), false)
})
