import { createClient } from "@/utils/supabase/server"
import { redirect } from "next/navigation"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { getSystemConfig } from "@/lib/config-db"
import { saveSettings } from "./actions"
import { isAdminUser } from "@/lib/admin-auth"

export default async function AdminSettingsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  const activeProvider = await getSystemConfig("ACTIVE_AI_PROVIDER") || "opencode"

  return (
    <div className="p-8 max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Link
          href="/admin"
          className="p-2 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50 transition-colors"
          title="返回后台"
        >
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-stone-900 tracking-tight">AI 模型配置</h1>
          <p className="text-xs text-stone-500 mt-0.5">这里只切换提供商；API Key 仅从 Vercel 服务端环境变量读取。</p>
        </div>
      </div>
      
      <form action={async (formData) => { "use server"; await saveSettings(formData); }} className="space-y-6 bg-white p-6 rounded-2xl border border-stone-200 shadow-sm">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Active AI Provider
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
          Save Settings
        </button>
      </form>
    </div>
  )
}
