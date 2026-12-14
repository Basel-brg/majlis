// Picks the reading direction of model text so Arabic answers that open with an
// English word (a library name, **bold** term) still read right-to-left.

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g
const LATIN = /[A-Za-z]/g
const CODE = /```[\s\S]*?(```|$)|`[^`\n]*`/g

export function textDir(text: string): 'rtl' | 'auto' {
  const prose = text.replace(CODE, ' ')
  const arabic = prose.match(ARABIC)?.length ?? 0
  const latin = prose.match(LATIN)?.length ?? 0
  return arabic > 0 && arabic >= latin ? 'rtl' : 'auto'
}
