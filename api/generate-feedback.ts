import type { VercelRequest, VercelResponse } from '@vercel/node'
import Anthropic from '@anthropic-ai/sdk'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return res.status(500).json({ error: 'ANTHROPIC_API_KEY not configured' })

  const { athleteName, period, stats } = req.body as {
    athleteName: string
    period: string
    stats: Record<string, unknown>
  }

  const client = new Anthropic({ apiKey })

  const prompt = `あなたはスポーツ栄養士・トレーナーです。以下のアスリートのコンディションデータを分析し、日本語で簡潔なフィードバックコメントを作成してください。

選手名: ${athleteName}
集計期間: ${period}

【データ】
${JSON.stringify(stats, null, 2)}

以下の形式で出力してください（合計400〜600字程度）：

■ 総合評価
（全体的なコンディション評価を2〜3文で）

■ 良かった点
・（箇条書き2〜3点）

■ 改善・注意点
・（箇条書き2〜3点）

■ 次の2週間に向けて
（具体的なアドバイスを2〜3文で）

数値への言及は具体的に行い、専門的すぎず選手本人が読んでも分かりやすい表現にしてください。`

  const message = await client.messages.create({
    model: 'claude-opus-4-5',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  })

  const text = message.content[0].type === 'text' ? message.content[0].text : ''
  res.status(200).json({ feedback: text })
}
