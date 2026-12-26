import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase'
import { TRAINING_TYPES } from '@/constants/alertThresholds'
import type { AthleteSettings } from '@/hooks/useAthleteSettings'

const TRAINING_LABEL = Object.fromEntries(TRAINING_TYPES.map(t => [t.value, t.label]))

const CARB_LABELS: Record<number, string> = {
  1: '提案量より少ない', 3: '通り', 5: '提案量より多い',
}

const COMPLIANCE_LABELS: Record<string, string> = {
  skipped: '食べられなかった',
  less: '少なく食べた',
  as_planned: '計画通り',
  more: '多く食べた',
}

export async function exportAthleteExcel(
  athleteId: string,
  athleteName: string,
  fromDate: string,
  toDate: string,
  settings?: AthleteSettings
) {
  const [subjRes, physRes, trainRes, mealRes] = await Promise.all([
    supabase.from('subjective_checks').select('*').eq('athlete_id', athleteId).gte('check_date', fromDate).lte('check_date', toDate).order('check_date'),
    supabase.from('physical_checks').select('*').eq('athlete_id', athleteId).gte('check_date', fromDate).lte('check_date', toDate).order('check_date'),
    supabase.from('training_logs').select('*').eq('athlete_id', athleteId).gte('log_date', fromDate).lte('log_date', toDate).order('log_date'),
    supabase.from('meal_logs').select('*').eq('athlete_id', athleteId).gte('log_date', fromDate).lte('log_date', toDate).order('log_date'),
  ])

  const s = settings

  const wb = XLSX.utils.book_new()

  // シート1: 主観的体調
  const subjRows = (subjRes.data ?? []).map(d => ({
    日付: d.check_date,
    起床時コンディション: d.morning_condition,
    ...(s?.show_fatigue_before !== false && { 練習前疲労度: d.fatigue_before }),
    ...(s?.show_fatigue_after !== false && { 練習後疲労度: d.fatigue_after }),
    睡眠の質: d.sleep_quality,
    睡眠時間: d.sleep_hours,
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(subjRows), '主観的体調')

  // シート2: 身体データ
  const physRows = (physRes.data ?? []).map(d => ({
    日付: d.check_date,
    ...(s?.show_weight !== false && { 体重_kg: d.weight_kg }),
    ...(s?.show_body_fat !== false && { 体脂肪率_pct: d.body_fat_pct }),
    ...(s?.show_heart_rate !== false && { 安静時心拍_bpm: d.resting_heart_rate }),
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(physRows), '身体データ')

  // シート3: トレーニング
  const trainRows = (trainRes.data ?? []).map(d => ({
    日付: d.log_date,
    種目: TRAINING_LABEL[d.training_type] ?? d.training_type,
    時間_分: d.duration_min,
    RPE: d.rpe,
    爆発力: d.explosive_power ?? '',
    持久力: d.endurance ?? '',
    運動後疲労: d.exercise_fatigue ?? '',
    メモ: d.notes ?? '',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trainRows), 'トレーニング')

  // シート4: 食事
  const mealRows = (mealRes.data ?? []).map(d => ({
    日付: d.log_date,
    練習後補食: d.post_exercise_meal ? 'はい' : 'いいえ',
    ...(s?.show_appetite !== false && { 食欲: d.appetite }),
    ...(s?.show_nutrition_balance !== false && { 栄養バランス: d.nutrition_balance }),
    ...(s?.show_meal_count !== false && { 食事回数: d.meal_count }),
    ...(s?.show_water_ml !== false && { 水分摂取量_ml: d.water_ml }),
    ...(s?.show_mushroom_seaweed !== false && { きのこ海藻: d.mushroom_seaweed ? 'はい' : 'いいえ' }),
    ...(s?.show_carb_intake !== false && {
      糖質_朝: CARB_LABELS[d.carb_breakfast] ?? d.carb_breakfast ?? '',
      糖質_昼: CARB_LABELS[d.carb_lunch] ?? d.carb_lunch ?? '',
      糖質_補食: CARB_LABELS[d.carb_snack] ?? d.carb_snack ?? '',
      糖質_夕: CARB_LABELS[d.carb_dinner] ?? d.carb_dinner ?? '',
    }),
    ...(s?.show_carb_snack !== false && {
      補食_和菓子: d.carb_snack_wagashi ? '○' : '',
      補食_果物: d.carb_snack_fruit ? '○' : '',
      補食_ジュースゼリー: d.carb_snack_juice_jelly ? '○' : '',
      補食_その他: d.carb_snack_other ?? '',
    }),
    ...(s?.show_protein_source !== false && {
      昼タンパク質_魚: d.protein_lunch_fish ? '○' : '',
      昼タンパク質_肉: d.protein_lunch_meat ? '○' : '',
      昼タンパク質_豆: d.protein_lunch_bean ? '○' : '',
      昼タンパク質_卵: d.protein_lunch_egg ? '○' : '',
      夕タンパク質_魚: d.protein_dinner_fish ? '○' : '',
      夕タンパク質_肉: d.protein_dinner_meat ? '○' : '',
      夕タンパク質_豆: d.protein_dinner_bean ? '○' : '',
      夕タンパク質_卵: d.protein_dinner_egg ? '○' : '',
    }),
    食事遵守度_朝: COMPLIANCE_LABELS[d.meal_compliance_breakfast] ?? d.meal_compliance_breakfast ?? '',
    食事遵守度_昼: COMPLIANCE_LABELS[d.meal_compliance_lunch] ?? d.meal_compliance_lunch ?? '',
    食事遵守度_補食: COMPLIANCE_LABELS[d.meal_compliance_snack] ?? d.meal_compliance_snack ?? '',
    食事遵守度_夕: COMPLIANCE_LABELS[d.meal_compliance_dinner] ?? d.meal_compliance_dinner ?? '',
    メモ: d.notes ?? '',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mealRows), '食事')

  // シート5: コンディション評価サマリー
  const subj = subjRes.data ?? []
  const meals = mealRes.data ?? []
  const trains = trainRes.data ?? []

  const avg = (arr: (number | null | undefined)[]) => {
    const vals = arr.filter((v): v is number => v != null)
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : ''
  }

  const countCompliance = (arr: (string | null | undefined)[], val: string) =>
    arr.filter(v => v === val).length

  const compBreakfast = meals.map(d => d.meal_compliance_breakfast)
  const compLunch = meals.map(d => d.meal_compliance_lunch)
  const compSnack = meals.map(d => d.meal_compliance_snack)
  const compDinner = meals.map(d => d.meal_compliance_dinner)

  const carbLabel = (n: number | null | undefined) => {
    if (n == null) return ''
    if (n <= 1) return '少ない'
    if (n <= 3) return '通り'
    return '多い'
  }
  const carbSummary = (arr: (number | null | undefined)[]) => {
    const filled = arr.filter(v => v != null)
    const counts = { 少ない: 0, 通り: 0, 多い: 0 }
    filled.forEach(v => { const l = carbLabel(v); if (l) counts[l as keyof typeof counts]++ })
    return `少ない:${counts['少ない']}日 / 通り:${counts['通り']}日 / 多い:${counts['多い']}日`
  }

  const totalDays = Math.round((new Date(toDate).getTime() - new Date(fromDate).getTime()) / 86400000) + 1

  const summaryRows = [
    { 項目: '集計期間', 値: `${fromDate} ～ ${toDate}（${totalDays}日間）` },
    { 項目: '入力日数（主観）', 値: `${subj.length}日` },
    { 項目: '入力日数（食事）', 値: `${meals.length}日` },
    { 項目: '入力日数（トレーニング）', 値: `${trains.length}日` },
    { 項目: '', 値: '' },
    { 項目: '【コンディション平均】', 値: '' },
    { 項目: '起床時コンディション（平均）', 値: avg(subj.map(d => d.morning_condition)) },
    ...(s?.show_fatigue_before !== false ? [{ 項目: '練習前疲労度（平均）', 値: avg(subj.map(d => d.fatigue_before)) }] : []),
    ...(s?.show_fatigue_after !== false ? [{ 項目: '練習後疲労度（平均）', 値: avg(subj.map(d => d.fatigue_after)) }] : []),
    { 項目: '睡眠の質（平均）', 値: avg(subj.map(d => d.sleep_quality)) },
    { 項目: '睡眠時間（平均）', 値: avg(subj.map(d => d.sleep_hours)) },
    { 項目: '', 値: '' },
    { 項目: '【食事遵守度（日数）】', 値: '' },
    { 項目: '朝食：計画通り', 値: `${countCompliance(compBreakfast, 'as_planned')}日` },
    { 項目: '朝食：少なく食べた', 値: `${countCompliance(compBreakfast, 'less')}日` },
    { 項目: '朝食：多く食べた', 値: `${countCompliance(compBreakfast, 'more')}日` },
    { 項目: '朝食：食べられなかった', 値: `${countCompliance(compBreakfast, 'skipped')}日` },
    { 項目: '昼食：計画通り', 値: `${countCompliance(compLunch, 'as_planned')}日` },
    { 項目: '昼食：少なく食べた', 値: `${countCompliance(compLunch, 'less')}日` },
    { 項目: '昼食：多く食べた', 値: `${countCompliance(compLunch, 'more')}日` },
    { 項目: '昼食：食べられなかった', 値: `${countCompliance(compLunch, 'skipped')}日` },
    { 項目: '補食：計画通り', 値: `${countCompliance(compSnack, 'as_planned')}日` },
    { 項目: '補食：少なく食べた', 値: `${countCompliance(compSnack, 'less')}日` },
    { 項目: '補食：多く食べた', 値: `${countCompliance(compSnack, 'more')}日` },
    { 項目: '補食：食べられなかった', 値: `${countCompliance(compSnack, 'skipped')}日` },
    { 項目: '夕食：計画通り', 値: `${countCompliance(compDinner, 'as_planned')}日` },
    { 項目: '夕食：少なく食べた', 値: `${countCompliance(compDinner, 'less')}日` },
    { 項目: '夕食：多く食べた', 値: `${countCompliance(compDinner, 'more')}日` },
    { 項目: '夕食：食べられなかった', 値: `${countCompliance(compDinner, 'skipped')}日` },
    ...(s?.show_carb_intake !== false ? [
      { 項目: '', 値: '' },
      { 項目: '【糖質摂取量（日数集計）】', 値: '' },
      { 項目: '朝食', 値: carbSummary(meals.map(d => d.carb_breakfast)) },
      { 項目: '昼食', 値: carbSummary(meals.map(d => d.carb_lunch)) },
      { 項目: '補食', 値: carbSummary(meals.map(d => d.carb_snack)) },
      { 項目: '夕食', 値: carbSummary(meals.map(d => d.carb_dinner)) },
    ] : []),
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'コンディション評価')

  const fileName = `${athleteName}_${fromDate}_${toDate}.xlsx`
  XLSX.writeFile(wb, fileName)
}
