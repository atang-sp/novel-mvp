"use server"

import { createClient } from "@/utils/supabase/server"
import { setSystemConfig } from "@/lib/config-db"
import { revalidatePath } from "next/cache"
import { isAdminUser } from "@/lib/admin-auth"
import { getLocalizedMessage } from "@/lib/localized-message"

export async function saveSettings(formData: FormData, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  const activeProvider = formData.get("ACTIVE_AI_PROVIDER")?.toString()
  if (activeProvider && ['opencode', 'google'].includes(activeProvider)) {
    await setSystemConfig("ACTIVE_AI_PROVIDER", activeProvider)
  }

  revalidatePath("/admin/settings")
  return { success: true }
}
