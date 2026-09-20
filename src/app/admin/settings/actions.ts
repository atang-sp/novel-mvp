"use server"

import { createClient } from "@/utils/supabase/server"
import { setSystemConfig } from "@/lib/config-db"
import { revalidatePath } from "next/cache"
import { isAdminUser } from "@/lib/admin-auth"

export async function saveSettings(formData: FormData) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('无权修改模型配置，请重新登录管理员账号。')
  }

  const activeProvider = formData.get("ACTIVE_AI_PROVIDER")?.toString()
  const opencodeKey = formData.get("OPENCODE_GO_API_KEY")?.toString()
  const googleKey = formData.get("GOOGLE_AI_API_KEY")?.toString()

  if (activeProvider) {
    await setSystemConfig("ACTIVE_AI_PROVIDER", activeProvider)
  }
  
  if (opencodeKey !== undefined && opencodeKey.trim() !== "") {
    await setSystemConfig("OPENCODE_GO_API_KEY", opencodeKey.trim())
  }
  
  if (googleKey !== undefined && googleKey.trim() !== "") {
    await setSystemConfig("GOOGLE_AI_API_KEY", googleKey.trim())
  }

  revalidatePath("/admin/settings")
  return { success: true }
}
