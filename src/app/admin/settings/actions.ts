"use server"

import { createClient } from "@/utils/supabase/server"
import { setSystemConfig } from "@/lib/config-db"
import { revalidatePath } from "next/cache"
import { isAdminUser } from "@/lib/admin-auth"

export async function saveSettings(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('无权修改模型配置，请重新登录管理员账号。')
  }

  const activeProvider = formData.get("ACTIVE_AI_PROVIDER")?.toString()
  if (activeProvider && ['opencode', 'google'].includes(activeProvider)) {
    await setSystemConfig("ACTIVE_AI_PROVIDER", activeProvider)
  }

  revalidatePath("/admin/settings")
  return { success: true }
}
