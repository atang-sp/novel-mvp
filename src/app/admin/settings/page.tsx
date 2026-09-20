import { getSystemConfig } from "@/lib/config-db"
import { saveSettings } from "./actions"

export default async function AdminSettingsPage() {
  const activeProvider = await getSystemConfig("ACTIVE_AI_PROVIDER") || "opencode"
  const opencodeKey = await getSystemConfig("OPENCODE_GO_API_KEY") || ""
  const googleKey = await getSystemConfig("GOOGLE_AI_API_KEY") || ""

  return (
    <div className="p-8 max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold mb-6">AI Model Settings</h1>
      
      <form action={async (formData) => { "use server"; await saveSettings(formData); }} className="space-y-6 bg-white p-6 rounded-lg shadow">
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

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Opencode Go API Key
          </label>
          <input
            type="password"
            name="OPENCODE_GO_API_KEY"
            defaultValue={opencodeKey}
            placeholder="Leave empty to keep current key or enter new key"
            className="w-full border-gray-300 rounded-md shadow-sm focus:border-indigo-500 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Google AI API Key
          </label>
          <input
            type="password"
            name="GOOGLE_AI_API_KEY"
            defaultValue={googleKey}
            placeholder="Leave empty to keep current key or enter new key"
            className="w-full border-gray-300 rounded-md shadow-sm focus:border-indigo-500 focus:ring-indigo-500"
          />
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
