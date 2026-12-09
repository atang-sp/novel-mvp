import { getSystemConfig } from "@/lib/config-db"
import { saveSettings } from "./actions"
import { getLocale, getTranslations } from "next-intl/server"

export default async function AdminSettingsPage() {
  const locale = await getLocale()
  const t = await getTranslations('AdminSettings')

  const activeProvider = await getSystemConfig("ACTIVE_AI_PROVIDER") || "opencode"

  return (
    <div className="py-8 px-4 sm:px-6 max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-stone-900 tracking-tight">{t('title')}</h1>
        <p className="text-xs text-stone-500 mt-0.5">{t('description')}</p>
      </div>
      
      <form action={async (formData) => { "use server"; await saveSettings(formData, locale); }} className="space-y-6 bg-white p-6 rounded-2xl border border-stone-200 shadow-sm">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            {t('provider')}
          </label>
          <select 
            name="ACTIVE_AI_PROVIDER" 
            defaultValue={activeProvider}
            className="w-full border-gray-300 rounded-md shadow-sm focus:border-indigo-500 focus:ring-indigo-500"
          >
            <option value="opencode">Opencode Go</option>
            <option value="google">Google AI</option>
          </select>
        </div>

        <button
          type="submit"
          className="w-full bg-indigo-600 text-white py-2 px-4 rounded-md hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
        >
          {t('save')}
        </button>
      </form>
    </div>
  )
}
