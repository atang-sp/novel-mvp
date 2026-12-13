const fs = require('node:fs')
const path = require('node:path')

module.exports = function browserIntlFixture(defaultLocale = 'zh') {
  const root = path.resolve(__dirname, '..')
  const catalogs = Object.fromEntries(['zh', 'en', 'zh-TW', 'ja'].map(locale => [
    locale,
    JSON.parse(fs.readFileSync(path.join(root, 'messages', `${locale}.json`), 'utf8')),
  ]))

  return {
    name: 'browser-intl-fixture',
    setup(build) {
      build.onResolve({ filter: /^next-intl$/ }, () => ({ path: 'next-intl', namespace: 'browser-intl-fixture' }))
      build.onLoad({ filter: /^next-intl$/, namespace: 'browser-intl-fixture' }, () => ({
        loader: 'js',
        contents: `
          const catalogs = ${JSON.stringify(catalogs)};
          const defaultLocale = ${JSON.stringify(defaultLocale)};
          const translators = new Map();
          const getLocale = () => window.__testLocale || defaultLocale;
          export const useLocale = getLocale;
          export const useTranslations = namespace => {
            if (!translators.has(namespace)) translators.set(namespace, (key, values = {}) => {
              const message = catalogs[getLocale()]?.[namespace]?.[key];
              if (typeof message !== 'string') return key;
              return message.replace(/\\{(\\w+)\\}/g, (placeholder, name) =>
                Object.hasOwn(values, name) ? String(values[name]) : placeholder,
              );
            });
            return translators.get(namespace);
          };
        `,
      }))
    },
  }
}
