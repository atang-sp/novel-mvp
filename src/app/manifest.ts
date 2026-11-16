import { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '窈歌AI · 沉浸式小说创作工坊',
    short_name: '窈歌AI',
    description: '窈歌AI 现代小说创作平台。专注角色羁绊与细腻心理，原子级防丢稿、极速流式生成与专属读者分享。',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#000000',
    icons: [
      {
        src: '/favicon.ico',
        sizes: 'any',
        type: 'image/x-icon',
      },
    ],
  }
}
