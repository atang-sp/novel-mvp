"use server"\n\nimport { setSystemConfig } from "@/lib/config-db"
import { revalidatePath } from "next/cache"

export async function saveSettings(formData: FormData) {
  const activeProvider = formData.get("ACTIVE_AI_PROVIDER")?.toString()
  const opencodeKey = formData.get("OPENCODE_GO_API_KEY")?.toString()
  const googleKey = formData.get("GOOGLE_AI_API_KEY")?.toString()

  if (activeProvider) {
    await setSystemConfig("ACTIVE_AI_PROVIDER", activeProvider)
  }
  
  if (opencodeKey !== undefined) {
    await setSystemConfig("OPENCODE_GO_API_KEY", opencodeKey)
  }
  
  if (googleKey !== undefined) {
    await setSystemConfig("GOOGLE_AI_API_KEY", googleKey)
  }

  revalidatePath("/admin/settings")
  return { success: true }
}
