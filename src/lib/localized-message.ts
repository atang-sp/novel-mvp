import enMessages from '../../messages/en.json'
import jaMessages from '../../messages/ja.json'
import zhMessages from '../../messages/zh.json'
import zhTwMessages from '../../messages/zh-TW.json'

const catalogs = {
  en: enMessages,
  ja: jaMessages,
  zh: zhMessages,
  'zh-TW': zhTwMessages,
} as const

type Locale = keyof typeof catalogs

function isLocale(locale: string): locale is Locale {
  return locale in catalogs
}

export function getLocalizedMessage(
  locale: string,
  namespace: string,
  key: string,
  values: Record<string, string | number> = {},
) {
  const activeLocale = isLocale(locale) ? locale : 'zh'
  const template = catalogs[activeLocale][namespace as keyof typeof zhMessages] as Record<string, string> | undefined
  const fallback = zhMessages[namespace as keyof typeof zhMessages] as Record<string, string> | undefined
  const message = template?.[key] || fallback?.[key] || key

  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder,
  )
}
