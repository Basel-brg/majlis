import React, { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import hl from 'highlight.js/lib/common'
import 'highlight.js/styles/github-dark.css'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import mark from './mark.svg'
import type { Id, Preferences } from '../types'
import { HIGHLIGHT_MAX_CHARS, COPY_FEEDBACK_MS } from '../limits.ts'
export const names = { codex: 'Codex', claude: 'Claude', agy: 'Gemini' }
/** Closes a dialog with Escape, only while its close button is available. */
export function useEscape(close: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, enabled])
}
/** Narrows a <select> value to one of the allowed options instead of casting it. */
export function pick<T extends string>(options: readonly T[], value: string): T | undefined {
  return options.find((option) => option === value)
}
export const tr = (ar: string, en: string) => (document.documentElement.lang === 'en' ? en : ar)
export function applyPrefs(p: Preferences) {
  document.documentElement.lang = p.language
  document.documentElement.dir = p.language === 'ar' ? 'rtl' : 'ltr'
  document.documentElement.dataset.theme =
    p.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p.theme
  document.title = tr('مجلس الموديلات', 'Majlis')
}
export function Brand({ id }: { id: Id }) {
  return (
    <strong className="provider" dir="ltr">
      {id === 'claude' ? (
        <span className="letter">C</span>
      ) : (
        <img className={id} src={id === 'agy' ? gemini : openai} alt="" />
      )}
      {names[id]}
    </strong>
  )
}
export function Logo() {
  return <img className="mark" src={mark} alt="" />
}
export function Copy({ text }: { text: string }) {
  const [done, set] = useState<'idle' | 'done' | 'error'>('idle')
  return (
    <button
      className="copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          set('done')
        } catch {
          set('error')
        }
        setTimeout(() => set('idle'), COPY_FEEDBACK_MS)
      }}
    >
      <span aria-live="polite">
        {done === 'done' ? '✓' : done === 'error' ? tr('تعذّر النسخ', 'Copy failed') : tr('نسخ', 'Copy')}
      </span>
    </button>
  )
}
function Code({ text, lang }: { text: string; lang: string }) {
  const result =
    lang && hl.getLanguage(lang) && text.length < HIGHLIGHT_MAX_CHARS
      ? hl.highlight(text, { language: lang, ignoreIllegals: true })
      : null
  return (
    <div className="codeblock" dir="ltr">
      <div>
        {lang || 'text'}
        <Copy text={text} />
      </div>
      <pre>{result ? <code dangerouslySetInnerHTML={{ __html: result.value }} /> : <code>{text}</code>}</pre>
    </div>
  )
}
export function StyledText({ text }: { text: string }) {
  return (
    <div className="md">
      <Markdown
        remarkPlugins={[gfm]}
        skipHtml
        components={{
          img: () => null,
          a: ({ children, href }) => (
            <span title={href}>
              {children}
              {href && (
                <>
                  {' '}
                  <bdi>{href}</bdi>
                </>
              )}
            </span>
          ),
          pre: ({ children }) => {
            if (!React.isValidElement<{ children: string; className?: string }>(children))
              return <pre>{children}</pre>
            return (
              <Code
                text={String(children.props.children)}
                lang={children.props.className?.replace('language-', '') || ''}
              />
            )
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}
