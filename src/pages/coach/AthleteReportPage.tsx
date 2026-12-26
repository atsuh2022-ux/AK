import { useState, useEffect, useRef } from 'react'
import { useParams, Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useAthleteList } from '@/hooks/useAthleteList'
import { useAthleteSettings } from '@/hooks/useAthleteSettings'
import { Button } from '@/components/ui/Button'

const toDateStr = (d: Date) => d.toISOString().split('T')[0]
const avg = (arr: (number | null | undefined)[]) => {
  const vals = arr.filter((v): v is number => v != null)
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null
}
const countComp = (arr: (string | null | undefined)[], val: string) => arr.filter(v => v === val).length
const CARB_LABEL: Record<number, string> = { 1: '少ない', 3: '通り', 5: '多い' }

function carbCount(arr: (number | null | undefined)[]) {
  const r = { 少ない: 0, 通り: 0, 多い: 0 }
  arr.forEach(v => { if (v != null) r[CARB_LABEL[v] as keyof typeof r]++ })
  return r
}

function BodyWeightChart({ weights, dates }: { weights: (number | null)[], dates: string[] }) {
  if (weights.every(w => w == null)) return null
  const vals = weights.filter((w): w is number => w != null)
  if (vals.length < 2) return null
  const minW = Math.min(...vals) - 0.5
  const maxW = Math.max(...vals) + 0.5
  const W = 520, H = 100, PAD = 32
  const xScale = (i: number) => PAD + (i / (dates.length - 1)) * (W - PAD * 2)
  const yScale = (v: number) => H - PAD / 2 - ((v - minW) / (maxW - minW)) * (H - PAD)
  const points = weights.map((w, i) => w != null ? `${xScale(i)},${yScale(w)}` : null)
  const lineParts: string[] = []
  let seg = ''
  points.forEach((p, i) => {
    if (p) { seg += (seg ? ' L' : 'M') + p }
    else if (seg) { lineParts.push(seg); seg = '' }
    if (i === points.length - 1 && seg) lineParts.push(seg)
  })
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: 100 }}>
      {lineParts.map((d, i) => <path key={i} d={d} fill="none" stroke="#3b82f6" strokeWidth="2" />)}
      {weights.map((w, i) => w != null ? (
        <g key={i}>
          <circle cx={xScale(i)} cy={yScale(w)} r="3" fill="#3b82f6" />
          <text x={xScale(i)} y={yScale(w) - 6} textAnchor="middle" fontSize="9" fill="#374151">{w}</text>
        </g>
      ) : null)}
      {dates.map((d, i) => (
        <text key={i} x={xScale(i)} y={H - 2} textAnchor="middle" fontSize="8" fill="#9ca3af">
          {d.slice(5)}
        </text>
      ))}
    </svg>
  )
}

export function AthleteReportPage() {
  const { id } = useParams<{ id: string }>()
  const { data: athletes } = useAthleteList()
  const athlete = athletes?.find(a => a.id === id)
  const { settings } = useAthleteSettings(id ?? '')

  const defaultTo = toDateStr(new Date())
  const defaultFrom = toDateStr(new Date(Date.now() - 14 * 24 * 60 * 60 * 1000))
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(defaultTo)
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<{
    subj: Record<string, unknown>[]
    phys: Record<string, unknown>[]
    train: Record<string, unknown>[]
    meal: Record<string, unknown>[]
  } | null>(null)

  const reportRef = useRef<HTMLDivElement>(null)
  const [feedback, setFeedback] = useState('')
  const [nextGoal, setNextGoal] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')

  async function fetchData() {
    if (!id) return
    setLoading(true)
    const [s, p, t, m] = await Promise.all([
      supabase.from('subjective_checks').select('*').eq('athlete_id', id).gte('check_date', from).lte('check_date', to).order('check_date'),
      supabase.from('physical_checks').select('*').eq('athlete_id', id).gte('check_date', from).lte('check_date', to).order('check_date'),
      supabase.from('training_logs').select('*').eq('athlete_id', id).gte('log_date', from).lte('log_date', to).order('log_date'),
      supabase.from('meal_logs').select('*').eq('athlete_id', id).gte('log_date', from).lte('log_date', to).order('log_date'),
    ])
    setData({
      subj: (s.data ?? []) as Record<string, unknown>[],
      phys: (p.data ?? []) as Record<string, unknown>[],
      train: (t.data ?? []) as Record<string, unknown>[],
      meal: (m.data ?? []) as Record<string, unknown>[],
    })
    setLoading(false)
  }

  useEffect(() => { void fetchData() }, [id])

  function handlePrint() { window.print() }

  async function generateAiFeedback() {
    if (!data || !athlete) return
    setAiLoading(true)
    setAiError('')
    try {
      const stats = {
        入力日数: { 主観: subj.length, 食事: meal.length, トレーニング: train.length },
        コンディション平均: {
          起床時コンディション: avgMorning,
          ...(s.show_fatigue_before && { 練習前疲労度: avgFatigueBefore }),
          ...(s.show_fatigue_after && { 練習後疲労度: avgFatigueAfter }),
          ...(s.show_sleep && { 睡眠の質: avgSleepQ, 睡眠時間_時間: avgSleepH }),
          ...(s.show_weight && { 体重_kg: avgWeight }),
          ...(s.show_body_fat && { 体脂肪率_pct: avgBodyFat }),
          平均RPE: avgRPE,
          平均練習時間_分: avgDuration,
        },
        食事遵守度_日数: {
          朝食: { 計画通り: countComp(compBreakfast, 'as_planned'), 少なく: countComp(compBreakfast, 'less'), 多く: countComp(compBreakfast, 'more'), 未摂取: countComp(compBreakfast, 'skipped') },
          昼食: { 計画通り: countComp(compLunch, 'as_planned'), 少なく: countComp(compLunch, 'less'), 多く: countComp(compLunch, 'more'), 未摂取: countComp(compLunch, 'skipped') },
          夕食: { 計画通り: countComp(compDinner, 'as_planned'), 少なく: countComp(compDinner, 'less'), 多く: countComp(compDinner, 'more'), 未摂取: countComp(compDinner, 'skipped') },
        },
        ...(s.show_carb_intake && {
          糖質摂取_日数: { 朝食: carbBreakfast, 昼食: carbLunch, 補食: carbSnack, 夕食: carbDinner },
        }),
        トレーニング内訳: trainTypes,
      }
      const res = await fetch('/api/generate-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ athleteName: athlete.full_name, period: `${from}〜${to}`, stats }),
      })
      if (!res.ok) throw new Error('API error')
      const json = await res.json() as { feedback: string }
      setFeedback(json.feedback)
    } catch {
      setAiError('生成に失敗しました。しばらく待ってから再試行してください。')
    } finally {
      setAiLoading(false)
    }
  }

  const s = settings
  const subj = data?.subj ?? []
  const phys = data?.phys ?? []
  const train = data?.train ?? []
  const meal = data?.meal ?? []

  const totalDays = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) + 1

  const avgMorning = avg(subj.map(d => d.morning_condition as number))
  const avgFatigueBefore = avg(subj.map(d => d.fatigue_before as number))
  const avgFatigueAfter = avg(subj.map(d => d.fatigue_after as number))
  const avgSleepQ = avg(subj.map(d => d.sleep_quality as number))
  const avgSleepH = avg(subj.map(d => d.sleep_hours as number))
  const avgWeight = avg(phys.map(d => d.weight_kg as number))
  const avgBodyFat = avg(phys.map(d => d.body_fat_pct as number))
  const avgHR = avg(phys.map(d => d.resting_heart_rate as number))

  const weightDates = phys.map(d => d.check_date as string)
  const weightVals = phys.map(d => d.weight_kg as number | null)

  const compBreakfast = meal.map(d => d.meal_compliance_breakfast as string | null)
  const compLunch = meal.map(d => d.meal_compliance_lunch as string | null)
  const compSnack = meal.map(d => d.meal_compliance_snack as string | null)
  const compDinner = meal.map(d => d.meal_compliance_dinner as string | null)

  const carbBreakfast = carbCount(meal.map(d => d.carb_breakfast as number | null))
  const carbLunch = carbCount(meal.map(d => d.carb_lunch as number | null))
  const carbSnack = carbCount(meal.map(d => d.carb_snack as number | null))
  const carbDinner = carbCount(meal.map(d => d.carb_dinner as number | null))

  const trainTypes = train.reduce<Record<string, number>>((acc, d) => {
    const t = d.training_type as string
    acc[t] = (acc[t] ?? 0) + 1
    return acc
  }, {})
  const avgRPE = avg(train.map(d => d.rpe as number))
  const avgDuration = avg(train.map(d => d.duration_min as number))

  const today = toDateStr(new Date())

  return (
    <div className="min-h-screen bg-gray-50">
      {/* 操作バー（印刷時は非表示） */}
      <div className="print:hidden bg-white border-b px-6 py-3 flex items-center gap-3 sticky top-0 z-10">
        <Link to={`/coach/athlete/${id}`}>
          <Button size="sm" variant="ghost">← 戻る</Button>
        </Link>
        <span className="font-semibold text-gray-700">{athlete?.full_name} コンディション評価レポート</span>
        <div className="ml-auto flex items-center gap-3">
          <label className="text-sm text-gray-500">期間：</label>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)}
            className="border border-gray-300 rounded px-2 py-1 text-sm" />
          <span className="text-gray-400">〜</span>
          <input type="date" value={to} onChange={e => setTo(e.target.value)}
            className="border border-gray-300 rounded px-2 py-1 text-sm" />
          <Button size="sm" onClick={() => void fetchData()} disabled={loading}>
            {loading ? '読込中...' : '更新'}
          </Button>
          <Button size="sm" variant="primary" onClick={handlePrint}>🖨️ 印刷・PDF保存</Button>
        </div>
      </div>

      {/* レポート本体 */}
      <div ref={reportRef} className="max-w-3xl mx-auto p-8 print:p-6 print:max-w-none">
        {/* ヘッダー */}
        <div className="flex justify-between items-start mb-1">
          <h1 className="text-2xl font-bold text-blue-700">
            {athlete?.full_name ?? ''}　コンディション評価
          </h1>
          <div className="text-right text-sm text-gray-500">
            <div>記録期間　{from}〜{to}（{totalDays}日間）</div>
            <div>作成日　{today}</div>
          </div>
        </div>
        <div className="border-t-2 border-blue-700 mb-5" />

        {/* 入力状況 */}
        <div className="mb-5 p-3 bg-gray-50 rounded-lg text-sm text-gray-600 flex gap-6">
          <span>主観的体調：<strong>{subj.length}日</strong>分</span>
          <span>食事：<strong>{meal.length}日</strong>分</span>
          <span>トレーニング：<strong>{train.length}日</strong>分</span>
          {phys.length > 0 && <span>身体測定：<strong>{phys.length}日</strong>分</span>}
        </div>

        {/* 体重推移グラフ */}
        {s.show_weight && phys.length >= 2 && (
          <div className="mb-6">
            <h2 className="text-base font-bold text-blue-700 border-b border-blue-200 pb-1 mb-3">体重の推移</h2>
            <BodyWeightChart weights={weightVals} dates={weightDates} />
          </div>
        )}

        {/* コンディション評価表 */}
        <div className="mb-6">
          <h2 className="text-base font-bold text-blue-700 border-b border-blue-200 pb-1 mb-3">コンディション評価</h2>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-blue-50">
                <th className="border border-gray-300 px-3 py-2 text-left font-semibold">項目</th>
                <th className="border border-gray-300 px-3 py-2 text-center font-semibold">平均値</th>
                <th className="border border-gray-300 px-3 py-2 text-center font-semibold">スケール</th>
                <th className="border border-gray-300 px-3 py-2 text-left font-semibold">コメント欄</th>
              </tr>
            </thead>
            <tbody>
              {avgMorning != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">起床時コンディション</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgMorning}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">1良〜5悪</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_fatigue_before && avgFatigueBefore != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">練習前疲労度</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgFatigueBefore}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">1良〜5悪</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_fatigue_after && avgFatigueAfter != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">練習後疲労度</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgFatigueAfter}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">1良〜5悪</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_sleep && avgSleepQ != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">睡眠の質</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgSleepQ}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">1良〜5悪</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_sleep && avgSleepH != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">睡眠時間（時間）</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgSleepH}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">時間</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_weight && avgWeight != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">体重（kg）</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgWeight}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">kg</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_body_fat && avgBodyFat != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">体脂肪率（%）</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgBodyFat}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">%</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {s.show_heart_rate && avgHR != null && (
                <tr>
                  <td className="border border-gray-300 px-3 py-2">安静時心拍数</td>
                  <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgHR}</td>
                  <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">bpm</td>
                  <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                </tr>
              )}
              {train.length > 0 && (
                <>
                  <tr>
                    <td className="border border-gray-300 px-3 py-2">平均RPE</td>
                    <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgRPE ?? '—'}</td>
                    <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">1〜10</td>
                    <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                  </tr>
                  <tr>
                    <td className="border border-gray-300 px-3 py-2">平均練習時間</td>
                    <td className="border border-gray-300 px-3 py-2 text-center font-bold">{avgDuration ?? '—'}</td>
                    <td className="border border-gray-300 px-3 py-2 text-center text-xs text-gray-500">分</td>
                    <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>

        {/* 食事遵守度 */}
        {meal.length > 0 && compBreakfast.some(v => v != null) && (
          <div className="mb-6">
            <h2 className="text-base font-bold text-blue-700 border-b border-blue-200 pb-1 mb-3">食事遵守度（日数）</h2>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-blue-50">
                  <th className="border border-gray-300 px-3 py-2 text-left font-semibold">食事</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">計画通り</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">少なく食べた</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">多く食べた</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">食べられなかった</th>
                  <th className="border border-gray-300 px-3 py-2 text-left font-semibold">コメント欄</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: '朝食', data: compBreakfast },
                  { label: '昼食', data: compLunch },
                  { label: '補食', data: compSnack },
                  { label: '夕食', data: compDinner },
                ].map(({ label, data: d }) => (
                  <tr key={label}>
                    <td className="border border-gray-300 px-3 py-2 font-medium">{label}</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{countComp(d, 'as_planned')}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{countComp(d, 'less')}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{countComp(d, 'more')}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{countComp(d, 'skipped')}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 糖質摂取量 */}
        {s.show_carb_intake && meal.length > 0 && meal.some(d => d.carb_breakfast != null || d.carb_lunch != null) && (
          <div className="mb-6">
            <h2 className="text-base font-bold text-blue-700 border-b border-blue-200 pb-1 mb-3">糖質摂取量（日数集計）</h2>
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-blue-50">
                  <th className="border border-gray-300 px-3 py-2 text-left font-semibold">食事</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">提案量より少ない</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">通り</th>
                  <th className="border border-gray-300 px-3 py-2 text-center font-semibold">提案量より多い</th>
                  <th className="border border-gray-300 px-3 py-2 text-left font-semibold">コメント欄</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: '朝食', data: carbBreakfast },
                  { label: '昼食', data: carbLunch },
                  { label: '補食', data: carbSnack },
                  { label: '夕食', data: carbDinner },
                ].map(({ label, data: d }) => (
                  <tr key={label}>
                    <td className="border border-gray-300 px-3 py-2 font-medium">{label}</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{d['少ない']}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{d['通り']}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-center">{d['多い']}日</td>
                    <td className="border border-gray-300 px-3 py-2 text-gray-300 text-xs">　</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* トレーニング内訳 */}
        {train.length > 0 && (
          <div className="mb-6">
            <h2 className="text-base font-bold text-blue-700 border-b border-blue-200 pb-1 mb-3">トレーニング内訳</h2>
            <div className="flex gap-4 text-sm">
              {Object.entries(trainTypes).map(([type, cnt]) => (
                <div key={type} className="bg-gray-50 rounded px-3 py-2">
                  <span className="font-medium">{type === 'practice' ? '実践トレーニング' : type === 'weight' ? 'ウエイトトレーニング' : '休養日'}</span>
                  <span className="ml-2 text-blue-700 font-bold">{String(cnt)}日</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* フィードバック・提案欄 */}
        <div className="mb-6">
          <div className="flex items-center justify-between border-b border-blue-200 pb-1 mb-3">
            <h2 className="text-base font-bold text-blue-700">フィードバック・提案</h2>
            <button
              onClick={() => void generateAiFeedback()}
              disabled={aiLoading || !data}
              className="print:hidden text-xs bg-green-600 text-white px-3 py-1 rounded-full disabled:opacity-50 hover:bg-green-700 transition-colors"
            >
              {aiLoading ? '⏳ 生成中...' : '✨ AIでコメント生成'}
            </button>
          </div>
          {aiError && <p className="text-red-500 text-sm mb-2 print:hidden">{aiError}</p>}
          <textarea
            value={feedback}
            onChange={e => setFeedback(e.target.value)}
            placeholder="ここにコーチのコメントを入力、またはAIコメント生成ボタンを押してください"
            className="w-full border border-gray-300 rounded p-3 min-h-32 text-sm text-gray-800 resize-y focus:outline-none focus:border-blue-400 print:border-gray-300 print:resize-none"
            rows={6}
          />
        </div>

        {/* 次回の目標 */}
        <div className="mb-4">
          <h2 className="text-base font-bold text-blue-700 border-b border-blue-200 pb-1 mb-3">次の2週間の目標・確認事項</h2>
          <textarea
            value={nextGoal}
            onChange={e => setNextGoal(e.target.value)}
            placeholder="次の2週間の目標や確認事項を入力してください"
            className="w-full border border-gray-300 rounded p-3 min-h-20 text-sm text-gray-800 resize-y focus:outline-none focus:border-blue-400 print:border-gray-300 print:resize-none"
            rows={4}
          />
        </div>

        <div className="text-xs text-gray-400 mt-6 print:mt-4">
          ※ 平均値は記録がある日のみの集計。スケールの数値が低いほど良好（1良〜5悪）。
        </div>
      </div>

      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 15mm; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>
    </div>
  )
}
