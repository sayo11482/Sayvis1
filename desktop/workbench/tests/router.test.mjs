import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyTask, likelyTextModel, rankLocalModels } from '../core/router.mjs'

const model = (id, name, parameterSize = '') => ({ id, model: name, parameterSize, label: 'local', kind: 'local' })

test('topic routing is deterministic and uses names as hints, not a quality claim', () => {
  assert.equal(classifyTask('این کد پایتون را دیباگ کن').id, 'code')
  assert.equal(classifyTask('كُد را اصلاح كن').id, 'code') // Arabic keyboard variants
  assert.equal(classifyTask('رياضي و معادله').id, 'math')
  assert.equal(classifyTask('Solve this equation in Python').id, 'code')
  assert.equal(classifyTask('یک نمونه C++ بده').id, 'code')
  assert.equal(classifyTask('refactor this C# function').id, 'code')
  assert.equal(classifyTask('جاوا').id, 'code')
  assert.equal(classifyTask('معادله و مسئلهٔ ریاضی را حل کن').id, 'math')
  assert.equal(classifyTask('این متن را ترجمه کن').id, 'writing')
  assert.equal(classifyTask('درباره علائم بیماری توضیح بده').id, 'medical')
  assert.equal(classifyTask('بندهای این قرارداد حقوقی را بررسی کن').id, 'legal')
  assert.equal(classifyTask('بودجه و هزینه را مرتب کن').id, 'finance')
  assert.equal(classifyTask('برای جلسه سه اقدام پیشنهاد بده').id, 'general')
  const models = [
    model('ollama|qwen3:8b', 'qwen3:8b', '8B'),
    model('ollama|qwen2.5-coder:1.5b', 'qwen2.5-coder:1.5b', '1.5B'),
    model('ollama|deepseek-r1:7b', 'deepseek-r1:7b', '7B'),
    model('ollama|nomic-embed-text:latest', 'nomic-embed-text:latest'),
    { id: 'openai|example', model: 'example-coder', kind: 'online', label: 'online' },
  ]
  const coding = rankLocalModels('یک برنامه پایتون بنویس', models)
  assert.equal(coding.candidates[0].model, 'qwen2.5-coder:1.5b')
  assert.match(coding.candidates[0].reason, /تقریبی/)
  assert.equal(rankLocalModels('یک معادله ریاضی حل کن', models).candidates[0].model, 'deepseek-r1:7b')
  assert.equal(rankLocalModels('برای جلسه برنامه بده', models).candidates[0].model, 'qwen3:8b')
  assert.equal(coding.candidates.length, 3) // neither embedding nor online is routed
  assert.deepEqual(rankLocalModels('یک برنامه پایتون بنویس', [...models].reverse()), coding)
  assert.equal(rankLocalModels('python code', [model('a', 'general:8b'), model('b', 'starcoder2')]).candidates[0].model, 'starcoder2')
  assert.equal(rankLocalModels('python code', [model('a', 'general:8b'), { ...model('b', 'unknown'), family: 'coder' }]).candidates[0].id, 'b')
  const domains = [model('a', 'general:8b'), model('b', 'medgemma:4b'), model('c', 'legal:2b'), model('d', 'finance:3b'), model('e', 'translator:2b')]
  assert.equal(rankLocalModels('توضیح بیماری', domains).candidates[0].id, 'b')
  assert.equal(rankLocalModels('بررسی قرارداد', domains).candidates[0].id, 'c')
  assert.equal(rankLocalModels('بررسی بودجه', domains).candidates[0].id, 'd')
  assert.equal(rankLocalModels('ترجمه متن', domains).candidates[0].id, 'e')
  assert.equal(rankLocalModels('کار روزمره', domains).candidates[0].id, 'a')
})

test('known embedding and audio-only model names/types are not auto-selected', () => {
  assert.equal(likelyTextModel(model('a', 'text-embedding-3-small')), false)
  assert.equal(likelyTextModel(model('b', 'nomic-embed-text:latest')), false)
  assert.equal(likelyTextModel(model('c', 'whisper:latest')), false)
  assert.equal(likelyTextModel({ ...model('d', 'generic'), type: 'embedding' }), false)
  assert.equal(likelyTextModel({ ...model('remote', 'coder'), remote: true }), false)
  assert.equal(likelyTextModel(model('e', 'qwen3:8b')), true)
  assert.equal(rankLocalModels('hello', [model('a', 'nomic-embed-text:latest')]).candidates.length, 0)
})
