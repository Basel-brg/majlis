const ids = ['codex', 'claude', 'agy']
import { run } from './src/main/engine.ts'
await Promise.all(
  ids
    .filter((id) => process.argv.length === 2 || process.argv.slice(2).includes(id))
    .map(async (id) => {
      try {
        const r = await run(
          id,
          'Reply with exactly MAJLIS_OK and nothing else. Do not use tools.',
          new AbortController().signal,
          () => {},
        )
        console.log(id, r.answer.trim() === 'MAJLIS_OK' ? 'MAJLIS_OK' : 'Unexpected response', r.tokens)
      } catch (e) {
        console.log(id, e.message)
        process.exitCode = 1
      }
    }),
)
