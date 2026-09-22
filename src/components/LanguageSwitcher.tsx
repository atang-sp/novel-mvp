"use client";

import { Globe } from 'lucide-react';
import { usePathname, useRouter } from '@/i18n/routing';
import { useLocale } from 'next-intl';

export default function LanguageSwitcher() {
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();

  const toggleLocale = () => {
    const nextLocale = locale === 'zh' ? 'en' : 'zh';
    router.replace(pathname, { locale: nextLocale });
  };

  return (
    <button
      onClick={toggleLocale}
      className="flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-stone-950 transition-colors px-2.5 py-1.5 rounded-lg hover:bg-stone-100"
      title={locale === 'zh' ? 'Switch to English' : '切换至中文'}
    >
      <Globe className="h-3.5 w-3.5 text-stone-500" />
      {locale === 'zh' ? 'EN' : '中'}
    </button>
  );
}
