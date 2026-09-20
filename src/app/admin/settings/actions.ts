"use server"

import { createClient } from "@/utils/supabase/server"
import { setSystemConfig } from "@/lib/config-db"
import { revalidatePath } from "next/cache"

export async function saveSettings(formData: FormData) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user || user.id !== process.env.ADMIN_USER_ID) {
    throw new Error('Unauthorized')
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
