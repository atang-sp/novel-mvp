import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  const next = searchParams.get('next') ?? '/stories'

  if (code) {
    const supabase = createClient()
    const { data: { session }, error } = await supabase.auth.exchangeCodeForSession(code)
    
    if (!error && session) {
      const user = session.user
      
      // 检查是否是首次登录（查询是否存在钱包记录）
      const { data: balanceRecord } = await supabase
        .from('user_balances')
        .select('credits')
        .eq('user_id', user.id)
        .single()
        
      if (!balanceRecord) {
        // 这是 OAuth 首次登录用户
        // 尝试从 OAuth Identity 提取用户名
        const metadata = user.user_metadata || {}
        const discourseUsername = metadata.preferred_username || metadata.custom_claims?.username || metadata.name || user.email?.split('@')[0]
        
        let forumPoints = 0
        
        if (discourseUsername && process.env.DISCOURSE_API_KEY) {
          try {
            // 请求 Discourse API 查询用户数据
            const discourseUrl = `https://atang-sp.run.place/u/${encodeURIComponent(discourseUsername)}.json`
            const discourseRes = await fetch(discourseUrl, {
              headers: {
                'Api-Key': process.env.DISCOURSE_API_KEY,
                'Api-Username': 'system',
                'Accept': 'application/json'
              }
            })
            
            if (discourseRes.ok) {
              const discourseData = await discourseRes.json()
              // 获取插件写入的 score 数据
              forumPoints = discourseData?.user?.community_level?.score || 0
            } else {
              console.warn(`[Discourse API] 无法获取用户 ${discourseUsername} 资料，状态码: ${discourseRes.status}`)
            }
          } catch (e) {
            console.error('[Discourse API] 查询积分失败:', e)
          }
        }
        
        // 折算额度：基础额度 20 + 积分折算 (每 10 积分 = 1 额度)
        const baseCredits = 20
        const convertedCredits = Math.floor(forumPoints / 10)
        const initialCredits = baseCredits + convertedCredits
        
        console.log(`[auth.callback] 初始化用户 ${user.id}: 论坛积分 ${forumPoints}, 发放额度 ${initialCredits}`)
        
        // 写入初始额度
        await supabase
          .from('user_balances')
          .upsert({ 
            user_id: user.id, 
            credits: initialCredits, 
            total_consumed: 0 
          }, { onConflict: 'user_id' })
      }

      return NextResponse.redirect(`${origin}${next}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=Authentication failed`)
}
