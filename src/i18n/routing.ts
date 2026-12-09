import {defineRouting} from 'next-intl/routing';
import {createNavigation} from 'next-intl/navigation';

export const routing = defineRouting({
  locales: ['en', 'zh', 'zh-TW'],
  defaultLocale: 'zh'
});

export const {Link, redirect, usePathname, useRouter, getPathname} = createNavigation(routing);
