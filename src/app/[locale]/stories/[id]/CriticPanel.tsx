'use client'

import React, { useState } from 'react'
import { AlertTriangle, CheckCircle2, XCircle, RotateCcw, ChevronDown, ChevronUp, Wand2, ShieldAlert, BookOpen, Flame, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { EvalResult } from '@/lib/eval-judge'

interface CriticPanelProps {
  evalReport: EvalResult | null
  isEvaluating: boolean
  isRefining: boolean
  isOpen: boolean
  onClose: () => void
  onRefine: () => void
  onReEvaluate: () => void
  onAcceptAndSave?: () => void
  isExtractingMemory?: boolean
  theme?: 'paper' | 'eye' | 'night'
}

export default function CriticPanel({
  evalReport,
  isEvaluating,
  isRefining,
  isOpen,
  onClose,
  onRefine,
  onReEvaluate,
  onAcceptAndSave,
  isExtractingMemory = false,
  theme = 'paper'
}: CriticPanelProps) {
  const [showAllRules, setShowAllRules] = useState(false)

  if (!isOpen) return null

  const finalScore = evalReport?.final_score ?? 0
  const isPassing = finalScore >= 85 && !evalReport?.needsRevision
  const violations = (evalReport?.evaluations || []).filter(e => e.violated)
  const passings = (evalReport?.evaluations || []).filter(e => !e.violated)

  const isNight = theme === 'night'

  return (
    <aside
      id="critic-panel"
      aria-label="毒舌主编面板"
      className={`fixed bottom-0 right-0 sm:bottom-6 sm:right-6 z-50 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border shadow-2xl backdrop-blur-xl transition-all duration-300 animate-in fade-in slide-in-from-bottom-5 ${
        isNight
          ? 'bg-stone-900/95 border-stone-700/80 text-stone-100 shadow-black/60'
          : 'bg-white/95 border-stone-200/90 text-stone-800 shadow-stone-400/40'
      }`}
    >
      {/* Header bar */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200/40 dark:border-stone-800/60 bg-gradient-to-r from-rose-500/10 via-amber-500/5 to-transparent rounded-t-2xl">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-rose-500/15 text-rose-500 ring-1 ring-rose-500/30">
            <Flame className="w-4 h-4 animate-pulse" />
          </div>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <span>毒舌主编质检台</span>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 border border-stone-200 dark:border-stone-700">
                严格 9 条红线
              </span>
            </h3>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            id="critic-re-eval-btn"
            variant="ghost"
            size="sm"
            onClick={onReEvaluate}
            disabled={isEvaluating || isRefining}
            className="h-7 px-2 text-xs text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
            title="重新阅卷"
          >
            <RotateCcw className={`w-3.5 h-3.5 mr-1 ${isEvaluating ? 'animate-spin' : ''}`} />
            {isEvaluating ? '阅卷中...' : '复核'}
          </Button>
          <button
            id="critic-close-btn"
            onClick={onClose}
            className="p-1.5 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
            aria-label="关闭主编面板"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Evaluating Skeleton */}
      {isEvaluating && (
        <div className="p-6 text-center space-y-3">
          <div className="inline-flex p-3 rounded-full bg-amber-500/10 text-amber-500 animate-spin">
            <RotateCcw className="w-6 h-6" />
          </div>
          <p className="text-sm font-medium text-stone-700 dark:text-stone-300">
            主编正在逐字逐句审阅，核查人体工学与物理动作常识...
          </p>
          <div className="w-48 mx-auto bg-stone-100 dark:bg-stone-800 rounded-full h-1.5 overflow-hidden">
            <div className="bg-gradient-to-r from-amber-500 to-rose-500 h-full w-2/3 animate-pulse rounded-full" />
          </div>
        </div>
      )}

      {/* Main Content */}
      {!isEvaluating && evalReport && (
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Score & Verdict Banner */}
          <div
            className={`p-4 rounded-xl border flex items-center justify-between gap-4 transition-colors ${
              isPassing
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-950 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-950 dark:text-rose-200'
            }`}
          >
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider">
                {isPassing ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    <span className="text-emerald-700 dark:text-emerald-400">已达出版级水准 ({finalScore}分)</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-rose-500" />
                    <span className="text-rose-700 dark:text-rose-400">存在扣分红线 ({finalScore}分)</span>
                  </>
                )}
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400">
                {isPassing
                  ? '动作人体工学符合现实、克制冷感、因果逻辑严密。'
                  : `共命中 ${violations.length} 项红线，建议使用【一键精修重写】快速修正。`}
              </p>
            </div>

            {/* Score Pill */}
            <div className="text-right shrink-0">
              <div
                className={`text-3xl font-extrabold tracking-tight tabular-nums ${
                  isPassing ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {finalScore}
                <span className="text-xs font-normal text-stone-400 ml-0.5">/100</span>
              </div>
            </div>
          </div>

          {/* Action Row */}
          <div className="flex flex-col gap-2 pt-1">
            {!isPassing && (
              <Button
                id="critic-auto-refine-btn"
                onClick={onRefine}
                disabled={isRefining}
                className="w-full h-10 bg-gradient-to-r from-rose-600 via-rose-500 to-amber-600 hover:from-rose-500 hover:to-amber-500 text-white font-medium text-xs sm:text-sm shadow-md shadow-rose-500/20 transition-all active:scale-[0.98] rounded-xl flex items-center justify-center gap-2"
              >
                <Wand2 className={`w-4 h-4 ${isRefining ? 'animate-spin' : ''}`} />
                {isRefining ? '主编正在流式精修中...' : '一键由毒舌主编重写精修'}
              </Button>
            )}

            {onAcceptAndSave && (
              <Button
                id="critic-accept-save-btn"
                onClick={onAcceptAndSave}
                disabled={isRefining || isExtractingMemory}
                variant={isPassing ? 'default' : 'outline'}
                className={`w-full h-10 text-xs sm:text-sm font-medium rounded-xl flex items-center justify-center gap-1.5 ${
                  isPassing ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/20' : ''
                }`}
              >
                <Check className="w-4 h-4" />
                {isExtractingMemory ? '正在提取事实并更新记忆库...' : '采纳并保存章节 (更新记忆库)'}
              </Button>
            )}
          </div>

          {/* Violations List */}
          {violations.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-rose-500 dark:text-rose-400 flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5" />
                <span>扣分明细与原因</span>
              </div>
              <div className="space-y-2">
                {violations.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-lg bg-rose-500/5 dark:bg-rose-950/20 border border-rose-500/20 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                        {item.rule}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-600 dark:text-rose-400 font-bold tabular-nums">
                        -{item.deduction} 分
                      </span>
                    </div>
                    <p className="text-stone-600 dark:text-stone-300 leading-relaxed pl-5">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Editor General Feedback Quote */}
          {evalReport.feedback && (
            <div className="p-3.5 rounded-xl bg-stone-100/70 dark:bg-stone-800/60 border border-stone-200/50 dark:border-stone-700/50 text-xs">
              <span className="font-semibold text-stone-800 dark:text-stone-200 block mb-1">
                💬 主编辛辣寄语：
              </span>
              <p className="italic text-stone-600 dark:text-stone-400 leading-relaxed">
                “{evalReport.feedback}”
              </p>
            </div>
          )}

          {/* Collapsible Passed Rules */}
          {passings.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAllRules(!showAllRules)}
                className="w-full flex items-center justify-between py-1.5 px-2 text-xs text-stone-500 hover:text-stone-700 dark:hover:text-stone-300 transition-colors rounded"
              >
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>已过审规则 ({passings.length} 项)</span>
                </span>
                {showAllRules ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {showAllRules && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {passings.map((item, idx) => (
                    <div
                      key={idx}
                      className="px-2.5 py-1.5 rounded-md bg-stone-100/50 dark:bg-stone-800/40 text-[11px] text-stone-600 dark:text-stone-400 flex items-center gap-1.5 truncate"
                      title={item.detail}
                    >
                      <span className="text-emerald-500 font-bold">✓</span>
                      <span className="truncate">{item.rule}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Footer Note */}
          <div className="pt-2 border-t border-stone-200/40 dark:border-stone-800/50 flex items-center gap-1.5 text-[11px] text-stone-400">
            <BookOpen className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <span>定稿保存后将自动提取伤情与新规矩至 Lorebook 记忆库。</span>
          </div>
        </div>
      )}
    </aside>
  )
}
