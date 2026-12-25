import assert from 'node:assert/strict'
import test from 'node:test'
import { ProviderRegistry } from '../core/providers.mjs'
import { assessCompany, assessSpecialists, TEAM_QUESTION, FOLLOWUP_QUESTION, INDIVIDUAL_QUESTIONS } from './live-assessment.mjs'

// These fixtures test the assessment plumbing, not model quality or a provider.
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })

test('synthetic assessment asks all roles, then passes actual same-role memory to a follow-up', async () => {
  const prompts = []
  let generation = 0, tests = 0
  const fetcher = async (url, options = {}) => {
    assert.ok(url.startsWith('http://127.0.0.1:19000/'))
    if (url.endsWith('/v1/models')) return json({ data: [{ id: 'synthetic-text' }] })
    assert.ok(url.endsWith('/v1/chat/completions'))
    const request = JSON.parse(options.body)
    const prompt = request.messages.find(item => item.role === 'user').content
    const code = prompt.match(/SAYVIS-CODE:\s*(\d{6})/)
    if (code) { tests++; return json({ choices: [{ message: { content: code[1] }, finish_reason: 'stop' }] }) }
    prompts.push(prompt)
    return json({ choices: [{ message: { content: `متن کاملاً ساختگی برای آزمون مسیر ${++generation}.` }, finish_reason: 'stop' }] })
  }
  const registry = new ProviderRegistry({ fetcher, env: {}, online: {},
    local: { lmstudio: { label: 'Synthetic test', endpoint: 'http://127.0.0.1:19000' } } })
  const report = await assessCompany({ registry, modelId: 'lmstudio|synthetic-text' })
  assert.equal(report.results.length, 2)
  assert.equal(report.results[0].question, TEAM_QUESTION)
  assert.equal(report.results[0].job.specialists.length, 5)
  assert.equal(report.results[0].job.steps.length, 7)
  assert.equal(report.results[0].memoryReadyForFollowup, true)
  assert.equal(report.results[1].question, FOLLOWUP_QUESTION)
  assert.deepEqual(report.results[1].job.specialists, ['ai'])
  assert.equal(tests, 2)
  assert.equal(prompts.length, 9)
  assert.ok(prompts[7].includes(FOLLOWUP_QUESTION) && prompts[7].includes(TEAM_QUESTION), 'follow-up receives the AI specialist’s own previous task')
  assert.match(report.note, /Manual content review/)
})

test('assessment requires an explicit local model and rejects a model marked remote', async () => {
  const registry = new ProviderRegistry({ env: {}, online: {},
    local: { lmstudio: { label: 'Synthetic test', endpoint: 'http://127.0.0.1:19000' } },
    fetcher: async (_url, options = {}) => {
      assert.equal(options.method, 'GET', 'no prompt should be sent for a remote model')
      return json({ data: [{ id: 'remote-text', remote: true }] })
    } })
  await assert.rejects(assessCompany({ registry, modelId: 'auto' }), /explicit local/)
  await assert.rejects(assessCompany({ registry, modelId: 'lmstudio|remote-text' }), /marked remote/)
})

test('short synthetic questions target each specialist separately without claiming to grade them', async () => {
  const prompts = []
  let generation = 0
  const registry = new ProviderRegistry({ env: {}, online: {},
    local: { lmstudio: { label: 'Synthetic test', endpoint: 'http://127.0.0.1:19000' } },
    fetcher: async (url, options = {}) => {
      if (url.endsWith('/v1/models')) return json({ data: [{ id: 'synthetic-text' }] })
      const prompt = JSON.parse(options.body).messages.find(item => item.role === 'user').content
      const code = prompt.match(/SAYVIS-CODE:\s*(\d{6})/)
      if (code) return json({ choices: [{ message: { content: code[1] }, finish_reason: 'stop' }] })
      prompts.push(prompt)
      return json({ choices: [{ message: { content: `پاسخ ساختگی ${++generation}` }, finish_reason: 'stop' }] })
    } })
  const report = await assessSpecialists({ registry, modelId: 'lmstudio|synthetic-text' })
  assert.deepEqual(report.results.map(result => result.scope), ['developer', 'network', 'ai', 'visual', 'instagram'])
  assert.deepEqual(report.results.map(result => result.question), INDIVIDUAL_QUESTIONS.map(item => item.question))
  assert.ok(report.results.every(result => result.job.steps.length === 2 && result.job.specialists.length === 1))
  assert.equal(prompts.length, 10)
  for (const [index, item] of INDIVIDUAL_QUESTIONS.entries()) assert.ok(prompts[index * 2].includes(item.question))
  assert.match(report.note, /Manual content review/)
})
