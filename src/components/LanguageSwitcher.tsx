"use client";

import { Globe } from 'lucide-react';
import { usePathname, useRouter } from '@/i18n/routing';
import { useLocale } from 'next-intl';
import { useTranslations } from 'next-intl'

export default function LanguageSwitcher() {
  const locale = useLocale();
  const t = useTranslations('LanguageSwitcher')
  const pathname = usePathname();
  const router = useRouter();

  const handleLocaleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextLocale = e.target.value;
    router.replace(pathname, { locale: nextLocale });
  };

  return (
    <div className="relative flex items-center">
      <Globe className="absolute left-2.5 h-3.5 w-3.5 text-stone-500 pointer-events-none" />
      <select
        value={locale}
        onChange={handleLocaleChange}
        className="appearance-none bg-transparent pl-7 pr-6 py-1.5 text-xs font-medium text-stone-600 hover:text-stone-950 transition-colors rounded-lg hover:bg-stone-100 cursor-pointer outline-none border-none ring-0 focus:ring-0"
        title={t('title')}
      >
        <option value="zh">简体中文</option>
        <option value="zh-TW">繁體中文</option>
        <option value="en">English</option>
        <option value="ja">日本語</option>
      </select>
      <div className="absolute right-2 pointer-events-none text-stone-400">
        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
      </div>
    </div>
  );
}
