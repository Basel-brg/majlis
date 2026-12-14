import { _electron } from 'playwright'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const profile = mkdtempSync(join(tmpdir(), 'majlis-smoke-'))
const db = new DatabaseSync(join(profile, 'council.sqlite'))
db.exec('CREATE TABLE prefs(k TEXT PRIMARY KEY,v TEXT)')
for (const id of ['claude', 'agy', 'codex']) {
  const bin = join(profile, id)
  writeFileSync(
    bin,
    `#!${process.execPath}
if(process.argv.includes('--version')){console.log('1.2.3');process.exit()}
if(['login','auth','usage','models'].includes(process.argv[2])){console.log('{"loggedIn":true}');process.exit()}
let input=''
process.stdin.on('data',chunk=>input+=chunk).on('end',()=>{
 const text=input.includes('Summarize the responses')?JSON.stringify({summary:'Consensus',recommendation:'Act',objection:'Risk',findings:[{topic:'Test',status:'agree',refs:[{ref:'R1',stance:'ok'}]}]}):'Answer ${id}'
 console.log('invalid')
 console.log(JSON.stringify(${id === 'claude' ? "{type:'result',result:text}" : id === 'agy' ? "{event:'result',result:{status:'OK',response:text}}" : "{type:'item.completed',item:{type:'agent_message',text}}"}))
})`,
    { mode: 0o700 },
  )
  db.prepare('INSERT INTO prefs VALUES(?,?)').run('bin-' + id, bin)
}
db.close()
let app
try {
  for (const restart of [false, true]) {
    app = await _electron.launch({
      executablePath: createRequire(import.meta.url)('electron'),
      args: [resolve('.'), '--user-data-dir=' + profile],
    })
    const page = await app.firstWindow()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.waitForSelector('aside', { timeout: 12000 })
    if (!restart) {
      await page.locator('.welcome .primary').click({ timeout: 5000 })
      await page.locator('main .intro button.primary').click({ timeout: 5000 })
      await page.evaluate(async () => {
        const api = window.majlis
        const { config } = await api.init()
        config.mode = 'debate'
        await api.configure(config)
        await api.send('', 'first question', config)
      })
      await page.waitForSelector('.map table', { timeout: 15000 }).catch(async (e) => {
        console.log(await page.locator('body').innerText(), errors)
        throw e
      })
      const state = await page.evaluate(async () => {
        const api = window.majlis
        const [entry] = await api.list()
        const chat = await api.load(entry.id)
        const loc = { chat: entry.id, turn: 0, stage: 0, id: 'claude' }
        await api.side(loc, 'private check')
        const found = await api.search('private check')
        return [chat.turns[0].stages.map((s) => s.length), found[0].private]
      })
      assert.deepEqual(state, [[3, 3], true])
    } else {
      await page.locator('.history button').first().click({ timeout: 5000 })
      await page.waitForSelector('.columns article', { timeout: 5000 })
      assert.equal(await page.locator('.columns article').count(), 3)
      assert.equal(await page.evaluate(async () => (await window.majlis.search('Consensus')).length), 1)
    }
    assert.deepEqual(errors, [])
    await app.close()
    app = undefined
  }
  console.log('PASS desktop debate, map, private follow-up, search, restart')
} finally {
  await app?.close()
  rmSync(profile, { recursive: true, force: true })
}
